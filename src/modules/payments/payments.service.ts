import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID, createHash } from 'crypto';
import { DataSource } from 'typeorm';
import { PaymentEntity, IdempotencyKeyEntity } from './entities/payments.entities';
import { OrderEntity } from '../orders/entities/orders.entities';
import { LedgerEntryEntity } from '../finance/entities/finance.entities';
import { refundFailedTechnicianVisit } from '../technicians/technician-refunds';

@Injectable()
export class PaymentsService {
  constructor(private readonly dataSource: DataSource) {}

  async confirmOnlineMock(
    userId: string,
    paymentId: string,
    idempotencyKey: string | undefined,
  ) {
    if (!idempotencyKey || idempotencyKey.length > 255) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'A valid Idempotency-Key header is required',
      });
    }
    const requestHash = createHash('sha256')
      .update(`ONLINE_MOCK:${paymentId}`)
      .digest('hex');
    return this.dataSource.transaction(async (manager) => {
      const payments = manager.getRepository(PaymentEntity);
      const pointer = await payments.findOneBy({ id: paymentId, userId });
      if (!pointer) throw new NotFoundException('PAYMENT_NOT_FOUND');
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: pointer.orderId }, lock: { mode: 'pessimistic_write' },
      });
      const payment = await payments.findOne({
        where: { id: paymentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!payment || payment.userId !== userId || payment.orderId !== pointer.orderId) {
        throw new NotFoundException('PAYMENT_NOT_FOUND');
      }

      const idempotencyKeys = manager.getRepository(IdempotencyKeyEntity);
      const priorRequest = await idempotencyKeys.findOne({
        where: { actorUserId: userId, idempotencyKey },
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

      if (payment.paymentMethod !== 'ONLINE_MOCK') {
        throw new UnprocessableEntityException('PAYMENT_METHOD_NOT_ONLINE_MOCK');
      }
      if (
        !order ||
        order.userId !== userId ||
        order.status === 'CANCELLED' ||
        payment.amount !== order.totalAmount ||
        payment.currency !== order.currency
      ) {
        throw new UnprocessableEntityException('PAYMENT_ORDER_MISMATCH');
      }
      if (payment.status === 'FAILED') {
        throw new ConflictException('PAYMENT_NOT_PAYABLE');
      }

      if (payment.status === 'PENDING') {
        const now = new Date();
        payment.status = 'PAID';
        payment.paidAt = now;
        payment.transactionReference = `MOCK-${randomUUID()}`;
        payment.updatedAt = now;
        await payments.save(payment);
        await manager.getRepository(LedgerEntryEntity).save({
          orderId: order.id,
          orderItemId: null,
          paymentId: payment.id,
          payoutId: null,
          insuranceSettlementId: null,
          ownerUserId: null,
          entryType: 'CHECKOUT_PAYMENT_COLLECTED',
          amount: payment.amount,
          currency: payment.currency,
          description: 'Online mock checkout payment',
          createdBy: userId,
          createdAt: now,
        });
        if (order.status === 'QUALITY_CHECKED') {
          await manager.query('SELECT advance_customer_order($1)', [order.id]);
        }
      }

      if (order.technicianRequested) await refundFailedTechnicianVisit(manager, order, payment);

      const response = {
        id: payment.id,
        orderId: payment.orderId,
        amount: payment.amount,
        currency: payment.currency,
        paymentMethod: payment.paymentMethod,
        status: payment.status,
        transactionReference: payment.transactionReference,
        paidAt: payment.paidAt,
      };
      const insertedKey = await manager.query(
        `INSERT INTO idempotency_keys
           (actor_user_id, idempotency_key, request_hash, response_status, response_body, created_at)
         VALUES ($1, $2, $3, 200, $4::jsonb, now())
         ON CONFLICT (actor_user_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [userId, idempotencyKey, requestHash, JSON.stringify(response)],
      ) as Array<{ id: string }>;
      if (!insertedKey.length) {
        const conflictingRequest = await idempotencyKeys.findOne({
          where: { actorUserId: userId, idempotencyKey },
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
}
