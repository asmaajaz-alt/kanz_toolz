import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { encodeCursor, parseCursor } from '../../../../common/pagination/cursor-pagination';
import { PaymentEntity } from '../../../payments/entities/payments.entities';
import { TechnicianReservationEntity } from '../../../technicians/entities/technicians.entities';
import { OrderEntity, OrderItemEntity, OrderLineEntity, OrderStatusHistoryEntity } from '../../entities/orders.entities';
import { OrderListQuery } from '../dto/order-list-query';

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

    const [lines, history, payment, technicianVisit] = await Promise.all([
      this.dataSource.getRepository(OrderLineEntity).find({
        where: { orderId: id }, order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.dataSource.getRepository(OrderStatusHistoryEntity).find({
        where: { orderId: id }, order: { createdAt: 'ASC', id: 'ASC' },
      }),
      this.dataSource.query<Array<Pick<PaymentEntity, 'id' | 'status' | 'paymentMethod' | 'amount' | 'currency' | 'paidAt'>
        & { amountDue: string | null }>>(`
        SELECT p.id, p.status, p.payment_method AS "paymentMethod", p.amount, p.currency, p.paid_at AS "paidAt",
          CASE WHEN p.status = 'PENDING' THEN p.amount - COALESCE(f.amount, 0) END AS "amountDue"
        FROM payments p LEFT JOIN technician_failed_fee_decisions f ON f.payment_id = p.id
        WHERE p.order_id = $1 AND p.user_id = $2
      `, [id, userId]).then(([payment]) => payment ?? null),
      order.technicianRequested ? this.dataSource.getRepository(TechnicianReservationEntity).findOne({
        where: { orderId: id },
        select: { startsAt: true, endsAt: true, status: true, assignedAt: true },
      }) : null,
    ]);
    const items = lines.length ? await this.dataSource.getRepository(OrderItemEntity).find({
      where: { orderLineId: In(lines.map((line) => line.id)) },
      order: { createdAt: 'ASC', id: 'ASC' },
    }) : [];
    const progressRows = await this.dataSource.query<Array<{ itemId: string; returnTaskStatus: string | null;
      returnInspectionRecorded: boolean; settlement: { decision: string; amount: string; refundMethod: string | null; settledAt: string } | null }>>(`
      SELECT i.id AS "itemId", t.status AS "returnTaskStatus",
        EXISTS (SELECT 1 FROM condition_reports r WHERE r.order_item_id = i.id AND r.stage = 'RETURN'
          AND r.pickup_task_id = t.id AND r.insurance_decision IS NOT NULL) AS "returnInspectionRecorded",
        CASE WHEN s.condition_report_id IS NOT NULL THEN jsonb_build_object(
          'decision', s.decision, 'amount', s.amount::text, 'refundMethod', s.refund_method, 'settledAt', s.settled_at
        ) END AS settlement
      FROM order_items i JOIN order_lines l ON l.id = i.order_line_id
      LEFT JOIN order_tasks t ON t.order_item_id = i.id AND t.task_type = 'RETURN_PICKUP'
      LEFT JOIN insurance_settlements s ON s.order_item_id = i.id
      WHERE l.order_id = $1
    `, [id]);
    const progress = new Map(progressRows.map(({ itemId, ...row }) => [itemId, row]));
    const itemsByLine = new Map<string, OrderItemEntity[]>();
    for (const item of items) {
      const group = itemsByLine.get(item.orderLineId) ?? [];
      group.push(item);
      itemsByLine.set(item.orderLineId, group);
    }

    return {
      ...orderSummary(order),
      technicianVisit,
      lines: lines.map(({ id, packageId, lineName, packageType, rentalStart, rentalEnd, deliveryAddressId, deliveryAddressSnapshot }) => ({
        id, packageId, lineName, packageType, rentalStart, rentalEnd, deliveryAddressId, deliveryAddressSnapshot,
        items: (itemsByLine.get(id) ?? []).map(({
          id, unitId, variantId, status, rentalStart, rentalEnd, rentalPrice, insuranceAmount, insuranceStatus,
        }) => ({ id, unitId, variantId, status, rentalStart, rentalEnd, rentalPrice, insuranceAmount, insuranceStatus,
          ...progress.get(id) })),
      })),
      history: history.map(({ id, fromStatus, toStatus, createdAt }) => ({ id, fromStatus, toStatus, createdAt })),
      payment,
    };
  }
}
