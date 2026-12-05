import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import { PaymentEntity, IdempotencyKeyEntity } from '../entities/payments.entities';
import { OrderEntity } from '../../orders/entities/orders.entities';
import { ActivityLogsService } from '../../activity-logs/services/activity-logs.service';
import { NotificationsService, SavedNotification } from '../../notifications/services/notifications.service';
import { collectOnlineMockPayment } from '../collect-online-mock-payment';
import { refundFailedTechnicianVisit } from '../../technicians/technician-refunds';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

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
    const notices: SavedNotification[] = [];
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
        await collectOnlineMockPayment(manager, payment, new Date());
        if (this.activity) {
          await this.activity.record(manager, {
            actorId: userId, action: 'PAYMENT_CONFIRMED', entityType: 'payment', entityId: payment.id,
          });
        }
        if (this.notifications) {
          notices.push(await this.notifications.save(manager, {
            userId, title: 'Payment confirmed', body: 'Your online payment was recorded.',
            notificationType: 'PAYMENT_CONFIRMED', referenceType: 'payment', referenceId: payment.id,
          }));
        }
        if (order.status === 'QUALITY_CHECKED') {
          await manager.query('SELECT advance_customer_order($1)', [order.id]);
          await this.recordClosure(manager, notices, order.id, userId);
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
    }).then(async (response) => {
      await this.notifications?.deliver(notices);
      return response;
    });
  }

  private async recordClosure(
    manager: import('typeorm').EntityManager,
    notices: SavedNotification[],
    orderId: string,
    actorId: string,
  ) {
    const [closed] = await manager.query<Array<{ status: string; userId: string }>>(
      'SELECT status, user_id AS "userId" FROM orders WHERE id = $1',
      [orderId],
    );
    if (closed?.status !== 'CLOSED') return;
    if (this.activity) {
      await this.activity.record(manager, {
        actorId, action: 'ORDER_CLOSED', entityType: 'order', entityId: orderId,
      });
    }
    if (this.notifications) {
      notices.push(await this.notifications.save(manager, {
        userId: closed.userId, title: 'Order closed', body: 'Your rental order is complete.',
        notificationType: 'ORDER_CLOSED', referenceType: 'order', referenceId: orderId,
      }));
    }
  }
}
