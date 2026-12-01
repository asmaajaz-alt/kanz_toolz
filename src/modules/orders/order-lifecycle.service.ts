import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OrderEntity, OrderStatusHistoryEntity } from './entities/orders.entities';

@Injectable()
export class OrderLifecycleService {
  constructor(private readonly dataSource: DataSource) {}

  recordReturned(orderId: string, actorId: string) {
    return this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrderEntity);
      const order = await orders.findOne({ where: { id: orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      const [admin] = await manager.query<Array<{ id: string }>>(`
        SELECT u.id FROM users u WHERE u.id = $1 AND u.status = 'ACTIVE'
          AND u.phone_verified_at IS NOT NULL AND u.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id = u.id AND r.name = 'ADMIN') FOR UPDATE OF u
      `, [actorId]);
      if (!admin) throw new ForbiddenException('ORDER_TRANSITION_FORBIDDEN');
      if (order.status !== 'RECEIVED') throw new ConflictException('ORDER_RETURN_TRANSITION_INVALID');
      await manager.query(`
        SELECT t.id FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id
        JOIN order_lines l ON l.id = i.order_line_id
        WHERE l.order_id = $1 AND t.task_type = 'RETURN_PICKUP' ORDER BY t.id FOR UPDATE OF t
      `, [orderId]);
      const [{ complete }] = await manager.query<Array<{ complete: boolean }>>(
        'SELECT order_return_evidence_complete($1) AS complete', [orderId],
      );
      if (!complete) throw new ConflictException('ORDER_RETURN_EVIDENCE_INCOMPLETE');
      await orders.update(orderId, { status: 'RETURNED' });
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId, fromStatus: 'RECEIVED', toStatus: 'RETURNED', changedBy: actorId,
      });
      return { orderId, status: 'RETURNED' as const };
    });
  }
}
