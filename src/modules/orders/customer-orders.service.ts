import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { encodeCursor, parseCursor } from '../../common/pagination/cursor-pagination';
import { PaymentEntity } from '../payments/entities/payments.entities';
import { OrderEntity, OrderItemEntity, OrderLineEntity, OrderStatusHistoryEntity } from './entities/orders.entities';
import { OrderListQuery } from './order-list-query';

function orderSummary(order: OrderEntity) {
  const {
    id, orderNumber, status, rentalTotal, insuranceTotal, deliveryZoneId, deliveryFee,
    technicianRequested, technicianFee, totalAmount, currency, createdAt, confirmedAt, completedAt,
  } = order;
  return {
    id, orderNumber, status, rentalTotal, insuranceTotal, deliveryZoneId, deliveryFee,
    technicianRequested, technicianFee, totalAmount, currency, createdAt, confirmedAt, completedAt,
  };
}

@Injectable()
export class CustomerOrdersService {
  constructor(private readonly dataSource: DataSource) {}

  async list(userId: string, { status, cursor, limit }: OrderListQuery) {
    const orders = this.dataSource.getRepository(OrderEntity);
    const query = orders.createQueryBuilder('orders').where('orders.userId = :userId', { userId });
    if (status) query.andWhere('orders.status = :status', { status });

    const position = parseCursor(cursor);
    if (position) {
      const anchor = await orders.findOne({
        where: { userId, id: position.id, status },
        select: { id: true, createdAt: true },
      });
      if (!anchor || anchor.createdAt.getTime() !== position.createdAt.getTime()) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'The pagination cursor is invalid.' });
      }
      // PostgreSQL retains sub-millisecond precision that JavaScript Date drops.
      query.andWhere(`(orders.createdAt, orders.id) < (
        SELECT anchor.created_at, anchor.id FROM orders anchor WHERE anchor.id = :anchorId
      )`, { anchorId: anchor.id });
    }

    const rows = await query.orderBy('orders.createdAt', 'DESC').addOrderBy('orders.id', 'DESC')
      .take(limit + 1).getMany();
    const items = rows.slice(0, limit);
    return {
      items: items.map(orderSummary),
      nextCursor: rows.length > limit ? encodeCursor(items[items.length - 1]) : null,
    };
  }

  async detail(userId: string, id: string) {
    const order = await this.dataSource.getRepository(OrderEntity).findOne({ where: { id, userId } });
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found.' });

    const [lines, history, payment] = await Promise.all([
      this.dataSource.getRepository(OrderLineEntity).find({
        where: { orderId: id }, order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.dataSource.getRepository(OrderStatusHistoryEntity).find({
        where: { orderId: id }, order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.dataSource.getRepository(PaymentEntity).findOne({ where: { orderId: id, userId } }),
    ]);
    const items = lines.length ? await this.dataSource.getRepository(OrderItemEntity).find({
      where: { orderLineId: In(lines.map((line) => line.id)) },
      order: { createdAt: 'ASC', id: 'ASC' },
    }) : [];
    const itemsByLine = new Map<string, OrderItemEntity[]>();
    for (const item of items) {
      const group = itemsByLine.get(item.orderLineId) ?? [];
      group.push(item);
      itemsByLine.set(item.orderLineId, group);
    }

    return {
      ...orderSummary(order),
      lines: lines.map(({ id, packageId, lineName, packageType, rentalStart, rentalEnd, deliveryAddressId }) => ({
        id, packageId, lineName, packageType, rentalStart, rentalEnd, deliveryAddressId,
        items: (itemsByLine.get(id) ?? []).map(({
          id, unitId, variantId, status, rentalStart, rentalEnd, rentalPrice, insuranceAmount, insuranceStatus,
        }) => ({ id, unitId, variantId, status, rentalStart, rentalEnd, rentalPrice, insuranceAmount, insuranceStatus })),
      })),
      history: history.map(({ id, fromStatus, toStatus, createdAt }) => ({ id, fromStatus, toStatus, createdAt })),
      payment: payment ? {
        id: payment.id,
        status: payment.status,
        paymentMethod: payment.paymentMethod,
        amount: payment.amount,
        currency: payment.currency,
        paidAt: payment.paidAt,
      } : null,
    };
  }
}
