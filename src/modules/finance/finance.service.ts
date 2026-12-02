import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID, createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import {
  CursorQueryDto,
  cursorPage,
  parseCursor,
} from '../../common/pagination/cursor-pagination';
import { IdempotencyKeyEntity } from '../payments/entities/payments.entities';
import {
  LedgerEntryEntity,
  PayoutConfirmationEntity,
  PayoutEntity,
} from './entities/finance.entities';
import { ConfirmPayoutDto } from './dto/payout.dto';

@Injectable()
export class FinanceService {
  constructor(private readonly dataSource: DataSource) {}

  async listPayouts(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const payouts = this.dataSource.getRepository(PayoutEntity);
    const builder = payouts
      .createQueryBuilder('payout')
      .orderBy('payout.createdAt', 'DESC')
      .addOrderBy('payout.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      const anchor = await payouts.findOneBy({ id: cursor.id });
      if (!anchor || anchor.createdAt.getTime() !== cursor.createdAt.getTime()) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'The pagination cursor is invalid.' });
      }
      builder.andWhere(`(payout.created_at, payout.id) < (
        SELECT anchor.created_at, anchor.id FROM payouts anchor WHERE anchor.id = :cursorId
      )`, { cursorId: anchor.id });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async approvePayout(adminUserId: string, payoutId: string) {
    return this.dataSource.transaction(async (manager) => {
      const payouts = manager.getRepository(PayoutEntity);
      const payout = await payouts.findOne({
        where: { id: payoutId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payout) throw new NotFoundException('PAYOUT_NOT_FOUND');
      if (payout.payoutMethod === 'BANK_TRANSFER') {
        throw new ConflictException('LEGACY_PAYOUT_READ_ONLY');
      }
      if (payout.status !== 'PENDING') {
        throw new ConflictException('PAYOUT_NOT_PENDING');
      }
      await this.requireOriginalCollection(manager, payout.orderId);
      payout.status = 'APPROVED';
      payout.approvedBy = adminUserId;
      payout.approvedAt = new Date();
      payout.updatedAt = new Date();
      return payouts.save(payout);
    });
  }

  async confirmPayout(
    adminUserId: string,
    payoutId: string,
    input: ConfirmPayoutDto,
    idempotencyKey: string | undefined,
  ) {
    if (!idempotencyKey?.trim() || idempotencyKey.length > 255) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'A valid Idempotency-Key header is required',
      });
    }
    if (input.method === 'ONLINE_MOCK' && input.cashReceivedConfirmed !== undefined) {
      throw new BadRequestException('CASH_CONFIRMATION_NOT_APPLICABLE');
    }
    if (input.method === 'CASH' && input.cashReceivedConfirmed === false) {
      throw new BadRequestException('CASH_RECEIPT_CONFIRMATION_REQUIRED');
    }
    const requestHash = createHash('sha256')
      .update(`PAYOUT_CONFIRM:${payoutId}:${input.method}`)
      .digest('hex');
    return this.dataSource.transaction(async (manager) => {
      const payouts = manager.getRepository(PayoutEntity);
      const payout = await payouts.findOne({
        where: { id: payoutId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payout) throw new NotFoundException('PAYOUT_NOT_FOUND');
      const keys = manager.getRepository(IdempotencyKeyEntity);
      const priorRequest = await keys.findOne({
        where: { actorUserId: adminUserId, idempotencyKey },
      });
      if (priorRequest) {
        if (priorRequest.requestHash !== requestHash) {
          throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
        }
        if (!priorRequest.responseBody) {
          throw new ConflictException('IDEMPOTENCY_RESULT_UNAVAILABLE');
        }
        return priorRequest.responseBody;
      }

      if (payout.payoutMethod !== null && payout.payoutMethod !== input.method) {
        throw new ConflictException('PAYOUT_METHOD_MISMATCH');
      }
      const collectedPaymentId = payout.status === 'PAID' ? null : await this.requireOriginalCollection(manager, payout.orderId);
      if (payout.status !== 'APPROVED' && payout.status !== 'PAID') {
        throw new ConflictException('PAYOUT_NOT_APPROVED');
      }
      if (payout.status === 'APPROVED') {
        if (payout.amount === '0.00') {
          throw new ConflictException({ code: 'PAYOUT_AMOUNT_NOT_POSITIVE', message: 'A payout disbursement requires a positive amount.' });
        }
        if (input.method === 'CASH' && input.cashReceivedConfirmed !== true) {
          throw new BadRequestException('CASH_RECEIPT_CONFIRMATION_REQUIRED');
        }
        const now = new Date();
        const reference = input.method === 'ONLINE_MOCK'
          ? `MOCK-PAYOUT-${randomUUID()}`
          : null;
        payout.status = 'PROCESSING';
        payout.payoutMethod = input.method;
        payout.updatedAt = now;
        await payouts.save(payout);
        await manager.getRepository(PayoutConfirmationEntity).save({
          payoutId: payout.id,
          method: input.method,
          amount: payout.amount,
          confirmedAt: now,
          confirmedBy: adminUserId,
          employeeId: null,
          orderTaskId: null,
          paymentReference: reference,
          ownerPaymentReceivedAt: input.method === 'CASH' ? now : null,
          notes: null,
          createdAt: now,
        });
        payout.status = 'PAID';
        payout.paymentReference = reference;
        payout.paidAt = now;
        payout.updatedAt = now;
        await payouts.save(payout);
        await manager.getRepository(LedgerEntryEntity).save({
          orderId: payout.orderId,
          orderItemId: null,
          paymentId: collectedPaymentId,
          payoutId: payout.id,
          insuranceSettlementId: null,
          ownerUserId: payout.ownerUserId,
          entryType: 'OWNER_PAYOUT_PAID',
          amount: payout.amount,
          currency: payout.currency,
          description: input.method === 'ONLINE_MOCK'
            ? 'Simulated online mock owner payout'
            : 'Admin-confirmed cash owner payout',
          createdBy: adminUserId,
          createdAt: now,
        });
      }

      const response = {
        payoutId: payout.id,
        status: payout.status,
        method: payout.payoutMethod,
        amount: payout.amount,
        currency: payout.currency,
        paymentReference: payout.paymentReference,
        paidAt: payout.paidAt,
      };
      const insertedKey = await manager.query(
        `INSERT INTO idempotency_keys
           (actor_user_id, idempotency_key, request_hash, response_status, response_body, created_at)
         VALUES ($1, $2, $3, 200, $4::jsonb, now())
         ON CONFLICT (actor_user_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [adminUserId, idempotencyKey, requestHash, JSON.stringify(response)],
      ) as Array<{ id: string }>;
      if (!insertedKey.length) {
        const conflictingRequest = await keys.findOne({
          where: { actorUserId: adminUserId, idempotencyKey },
        });
        if (
          !conflictingRequest ||
          conflictingRequest.requestHash !== requestHash ||
          !conflictingRequest.responseBody
        ) {
          throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
        }
        return conflictingRequest.responseBody;
      }
      return response;
    });
  }

  private async requireOriginalCollection(manager: EntityManager, orderId: string): Promise<string> {
    const [{ id }] = await manager.query<Array<{ id: string | null }>>(
      'SELECT verified_supplier_payout_collection($1) AS id', [orderId],
    );
    if (!id) throw new ConflictException({
      code: 'ORIGINAL_CUSTOMER_COLLECTION_REQUIRED',
      message: 'Verified full original customer collection is required.',
    });
    return id;
  }
}
