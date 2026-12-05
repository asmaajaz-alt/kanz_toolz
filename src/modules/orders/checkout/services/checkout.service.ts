import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { ActivityLogsService } from '../../../activity-logs/services/activity-logs.service';
import { AvailabilityService } from '../../../availability/services/availability.service';
import { NotificationsService, SavedNotification } from '../../../notifications/services/notifications.service';
import { DeliveryZonesService } from '../../../delivery/zones/services/delivery-zones.service';
import { OrderTaskEntity } from '../../../delivery/entities/delivery.entities';
import { IdempotencyKeyEntity, PaymentEntity } from '../../../payments/entities/payments.entities';
import { collectOnlineMockPayment } from '../../../payments/collect-online-mock-payment';
import {
  CheckoutQuoteEntity, OrderEntity, OrderItemEntity, OrderLineEntity, OrderStatusHistoryEntity, QuoteItemEntity,
} from '../../entities/orders.entities';

@Injectable()
export class CheckoutService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly availability: AvailabilityService,
    private readonly deliveryZones: DeliveryZonesService,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  confirm(userId: string, quoteId: string, paymentMethod: 'CASH' | 'ONLINE_MOCK', key?: string) {
    if (!key?.trim() || key.length > 255) throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    quoteId = quoteId.toLowerCase();
    const hash = createHash('sha256').update(`CHECKOUT:${quoteId}:${paymentMethod}`).digest('hex');
    const notices: SavedNotification[] = [];
    return this.dataSource.transaction(async (manager) => {
      const quotes = manager.getRepository(CheckoutQuoteEntity);
      const quote = await quotes.findOne({
        where: { id: quoteId, userId }, lock: { mode: 'pessimistic_write' },
      });
      if (!quote) throw new NotFoundException('QUOTE_NOT_FOUND');
      const prior = await manager.getRepository(IdempotencyKeyEntity).findOneBy({ actorUserId: userId, idempotencyKey: key });
      if (prior) {
        if (prior.requestHash !== hash || !prior.responseBody) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
        return prior.responseBody;
      }
      if (!quote.expiresAt) throw new ConflictException('QUOTE_REISSUE_REQUIRED');
      const [{ live }] = await manager.query<Array<{ live: boolean }>>(
        'SELECT expires_at > clock_timestamp() AS live FROM checkout_quotes WHERE id = $1', [quote.id],
      );
      if (!live) throw new ConflictException('QUOTE_EXPIRED');
      if (quote.status !== 'PENDING') throw new ConflictException('QUOTE_NOT_CONFIRMABLE');

      const items = await manager.getRepository(QuoteItemEntity).find({
        where: { quoteId }, order: { id: 'ASC' },
      });
      const address = items[0]?.deliveryAddressSnapshot;
      if (!address || items.some((item) => item.deliveryAddressSnapshot?.id !== address.id)) {
        throw new ConflictException('QUOTE_REISSUE_REQUIRED');
      }
      const zone = await this.deliveryZones.resolveAddress(address.city, address.area, manager);
      if (zone.id !== quote.deliveryZoneId) throw new ConflictException('DELIVERY_ZONE_CHANGED');
      const units = await manager.query<Array<{ id: string; variant_id: string; owner_user_id: string | null }>>(
        'SELECT id, variant_id, owner_user_id FROM units WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [items.map(({ unitId }) => unitId)],
      );
      const byId = new Map(units.map((unit) => [unit.id, unit]));
      const orders = manager.getRepository(OrderEntity);
      const [{ now }] = await manager.query<Array<{ now: Date }>>('SELECT clock_timestamp() AS now');
      const order = await orders.save(orders.create({
        orderNumber: randomUUID(), userId, quoteId, status: 'PENDING', rentalTotal: quote.rentalTotal,
        insuranceTotal: quote.insuranceTotal, deliveryZoneId: quote.deliveryZoneId, deliveryFee: quote.deliveryFee,
        technicianRequested: quote.technicianRequested, technicianFee: quote.technicianFee,
        totalAmount: quote.totalAmount, currency: quote.currency, confirmedAt: now,
      }));
      const lines = manager.getRepository(OrderLineEntity);
      const orderItems = manager.getRepository(OrderItemEntity);
      const tasks = manager.getRepository(OrderTaskEntity);
      const lineIds = new Map<string, string>();
      for (const item of items) {
        const { rentalStart, rentalEnd, packageTypeSnapshot, deliveryAddressSnapshot } = item;
        if (!rentalStart || !rentalEnd || rentalEnd <= rentalStart || !packageTypeSnapshot || !deliveryAddressSnapshot) {
          throw new ConflictException('QUOTE_REISSUE_REQUIRED');
        }
        const unit = byId.get(item.unitId);
        if (!unit || unit.variant_id !== item.variantId || unit.owner_user_id !== item.ownerUserId
          || !(await this.availability.evaluate(userId, item.unitId, rentalStart, rentalEnd, manager)).available) {
          throw new ConflictException('UNIT_NOT_AVAILABLE');
        }
        let lineId = lineIds.get(item.cartLineId);
        if (!lineId) {
          const line = await lines.save(lines.create({
            orderId: order.id, packageId: item.packageIdSnapshot, packageType: packageTypeSnapshot, lineName: item.lineNameSnapshot,
            rentalStart, rentalEnd, deliveryAddressId: null, deliveryAddressSnapshot,
          }));
          lineId = line.id;
          lineIds.set(item.cartLineId, lineId);
        }
        const saved = await orderItems.save(orderItems.create({
          orderLineId: lineId, unitId: item.unitId, ownerUserId: item.ownerUserId, variantId: item.variantId,
          rentalStart, rentalEnd, rentalPrice: item.rentalPrice, commissionRate: item.commissionRate,
          ownerAmount: item.ownerAmount, platformCommission: item.platformCommission, insuranceAmount: item.insuranceAmount,
        }));
        await manager.query(
          "INSERT INTO unit_blocks (unit_id, order_item_id, blocked_period) VALUES ($1, $2, tstzrange($3, $4, '[)'))",
          [item.unitId, saved.id, rentalStart, rentalEnd],
        );
        await tasks.insert([
          { orderItemId: saved.id, taskType: 'DELIVERY_TO_CLIENT', status: 'PENDING' },
          { orderItemId: saved.id, taskType: 'RETURN_PICKUP', status: 'PENDING' },
        ]);
      }
      if (quote.technicianRequested) {
        await manager.query(
          'INSERT INTO technician_reservations (order_id, starts_at, ends_at, fee) VALUES ($1, $2, $3, $4)',
          [order.id, quote.technicianStart, quote.technicianEnd, quote.technicianFee],
        );
      }
      const payments = manager.getRepository(PaymentEntity);
      const payment = await payments.save(payments.create({
        orderId: order.id, userId, amount: quote.totalAmount, currency: quote.currency,
        paymentMethod, status: 'PENDING',
      }));
      if (paymentMethod === 'ONLINE_MOCK') await collectOnlineMockPayment(manager, payment, now);
      if (this.activity) {
        await this.activity.record(manager, { actorId: userId, action: 'ORDER_CREATED', entityType: 'order', entityId: order.id });
        if (paymentMethod === 'ONLINE_MOCK') {
          await this.activity.record(manager, { actorId: userId, action: 'PAYMENT_CONFIRMED', entityType: 'payment', entityId: payment.id });
        }
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId, title: 'Order confirmed', body: 'Your rental order was created.',
          notificationType: 'ORDER_CREATED', referenceType: 'order', referenceId: order.id,
        }));
        if (paymentMethod === 'ONLINE_MOCK') {
          notices.push(await this.notifications.save(manager, {
            userId, title: 'Payment confirmed', body: 'Your online payment was recorded.',
            notificationType: 'PAYMENT_CONFIRMED', referenceType: 'payment', referenceId: payment.id,
          }));
        }
      }
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId: order.id, toStatus: 'PENDING', changedBy: userId,
      });
      const consumed = await quotes.createQueryBuilder().update().set({ status: 'CONFIRMED' })
        .where("id = :quoteId AND status = 'PENDING' AND expires_at > clock_timestamp()", { quoteId }).execute();
      if (consumed.affected !== 1) throw new ConflictException('QUOTE_EXPIRED');
      const response = {
        orderId: order.id, orderNumber: order.orderNumber, status: order.status, quoteId,
        payment: { id: payment.id, method: paymentMethod, amount: payment.amount, currency: payment.currency, status: payment.status },
      };
      const inserted = await manager.query<Array<{ id: string }>>(
        `INSERT INTO idempotency_keys (actor_user_id, idempotency_key, request_hash, response_status, response_body)
         VALUES ($1, $2, $3, 201, $4::jsonb) ON CONFLICT (actor_user_id, idempotency_key) DO NOTHING RETURNING id`,
        [userId, key, hash, JSON.stringify(response)],
      );
      if (!inserted.length) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      return response;
    }).catch((error: unknown) => {
      if (typeof error === 'object' && error && 'code' in error && error.code === '23P01') {
        throw new ConflictException('UNIT_NOT_AVAILABLE');
      }
      throw error;
    }).then(async (response) => {
      await this.notifications?.deliver(notices);
      return response;
    });
  }
}
