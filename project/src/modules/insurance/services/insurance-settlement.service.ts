import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { ActivityLogsService } from '../../activity-logs/services/activity-logs.service';
import { NotificationsService, SavedNotification } from '../../notifications/services/notifications.service';
import { LedgerEntryEntity } from '../../finance/entities/finance.entities';
import { OrderEntity, OrderStatusHistoryEntity } from '../../orders/entities/orders.entities';
import { IdempotencyKeyEntity, PaymentEntity } from '../../payments/entities/payments.entities';
import { confirmMockRefund } from '../../payments/confirm-mock-refund';
import { SettleInsuranceDto } from '../dto/settle-insurance.dto';

export interface SettlementView {
  id: string;
  orderItemId: string;
  conditionReportId: string;
  unitId: string;
  decision: 'GOOD' | 'NOT_GOOD';
  amount: string;
  currency: 'SYP';
  originalPaymentMethod: 'CASH' | 'ONLINE_MOCK';
  refundMethod: 'CASH' | 'ONLINE_MOCK' | null;
  refundReference: string | null;
  settledAt: string;
}

@Injectable()
export class InsuranceSettlementService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async settle(orderId: string, itemId: string, actorId: string, input: SettleInsuranceDto, key?: string) {
    if (!key?.trim() || key.length > 255) throw new BadRequestException('IDEMPOTENCY_KEY_REQUIRED');
    const requestHash = (previousMethod?: unknown) => createHash('sha256').update(JSON.stringify([
      'insurance-settlement', orderId, itemId, input.conditionReportId, previousMethod, input.cashReceivedConfirmed,
    ])).digest('hex');
    const hash = requestHash();
    const notices: SavedNotification[] = [];
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('ORDER_ITEM_NOT_FOUND');
      const [actor] = await manager.query<Array<{ employeeId: string }>>(`
        SELECT e.id AS "employeeId" FROM users u JOIN employees e ON e.user_id = u.id
        WHERE u.id = $1 AND u.status = 'ACTIVE' AND u.deleted_at IS NULL AND u.phone_verified_at IS NOT NULL
          AND e.is_active AND e.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
            WHERE ur.user_id = u.id AND r.name = 'EMPLOYEE' AND p.name = 'employee.task.update')
        FOR UPDATE OF u, e
      `, [actorId]);
      if (!actor) throw new ForbiddenException('SETTLEMENT_ACTOR_NOT_ELIGIBLE');
      const [item] = await manager.query<Array<{ unitId: string; amount: string; taskId: string; assignee: string | null }>>(`
        SELECT i.unit_id AS "unitId", i.insurance_amount AS amount, t.id AS "taskId", t.assigned_employee_id AS assignee
        FROM order_items i JOIN order_lines l ON l.id = i.order_line_id
        JOIN order_tasks t ON t.order_item_id = i.id AND t.task_type = 'RETURN_PICKUP'
        WHERE i.id = $1 AND l.order_id = $2 FOR UPDATE OF i, t
      `, [itemId, orderId]);
      if (!item) throw new NotFoundException('ORDER_ITEM_NOT_FOUND');
      if (item.assignee !== actor.employeeId) throw new ForbiddenException('SETTLEMENT_TASK_NOT_ASSIGNED');

      const keys = manager.getRepository(IdempotencyKeyEntity);
      const prior = await keys.findOneBy({ actorUserId: actorId, idempotencyKey: key });
      if (prior) {
        const saved = prior.responseBody;
        // Accept already-recorded refunds whose request hashes included the original method.
        const legacyMethod = saved?.refundMethod;
        const legacyMatch = (legacyMethod === 'CASH' || legacyMethod === 'ONLINE_MOCK')
          && prior.requestHash === requestHash(legacyMethod);
        if (!saved || (prior.requestHash !== hash && !legacyMatch)) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
        return prior.responseBody;
      }
      const [report] = await manager.query<Array<{ decision: 'GOOD' | 'NOT_GOOD' }>>(`
        SELECT r.insurance_decision AS decision FROM condition_reports r JOIN return_unit_events e
          ON e.task_id = r.pickup_task_id AND e.event_type = 'PICKED_UP' AND e.actor_user_id = r.actor_user_id
        WHERE r.id = $1 AND r.order_item_id = $2 AND r.stage = 'RETURN' AND e.task_id = $3
          AND e.order_id = $4 AND e.unit_id = $5 AND r.actor_user_id = $6 AND e.employee_id = $7
      `, [input.conditionReportId, itemId, item.taskId, orderId, item.unitId, actorId, actor.employeeId]);
      if (!report?.decision) throw new ConflictException('INITIAL_INSURANCE_DECISION_REQUIRED');
      if (!['RECEIVED', 'IN_RENTAL', 'RETURNED', 'QUALITY_CHECKED'].includes(order.status)) throw new ConflictException('ORDER_NOT_SETTLEABLE');
      const payment = await manager.getRepository(PaymentEntity).findOne({
        where: { orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!payment || payment.userId !== order.userId || payment.status !== 'PAID'
        || payment.amount !== order.totalAmount || payment.currency !== 'SYP' || order.currency !== 'SYP') {
        throw new ConflictException('ORIGINAL_PAID_PAYMENT_REQUIRED');
      }

      if ((await manager.query('SELECT id FROM insurance_settlements WHERE order_item_id = $1', [itemId]) as unknown[]).length) {
        throw new ConflictException('INSURANCE_ALREADY_SETTLED');
      }
      const refund = report.decision === 'GOOD';
      if (!refund && input.cashReceivedConfirmed != null) {
        throw new BadRequestException('RETENTION_HAS_NO_REFUND');
      }
      const cash = refund && payment.paymentMethod === 'CASH';
      if (cash ? input.cashReceivedConfirmed !== true : input.cashReceivedConfirmed != null) {
        throw new ConflictException('CASH_REFUND_CONFIRMATION_INVALID');
      }
      let refundReference: string | null = null;
      if (refund && payment.paymentMethod === 'ONLINE_MOCK') {
        refundReference = confirmMockRefund(payment, item.amount, key);
      }
      const now = new Date();
      const [{ id }] = await manager.query<Array<{ id: string }>>(`
        INSERT INTO insurance_settlements (order_item_id, condition_report_id, employee_id, decision, amount,
          refund_method, payment_id, original_payment_reference, refund_reference, cash_received_confirmed, settled_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id
      `, [itemId, input.conditionReportId, actor.employeeId, report.decision, item.amount,
        refund ? payment.paymentMethod : null, payment.id, payment.transactionReference, refundReference, cash ? true : null, now]);
      await manager.getRepository(LedgerEntryEntity).insert({
        orderId, orderItemId: itemId, paymentId: payment.id, insuranceSettlementId: id,
        entryType: refund ? 'INSURANCE_REFUNDED' : 'INSURANCE_RETAINED',
        amount: item.amount, currency: 'SYP', createdBy: actorId, createdAt: now,
      });
      await manager.query('UPDATE order_items SET insurance_status = $1 WHERE id = $2', [refund ? 'REFUNDED' : 'RETAINED', itemId]);
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId, fromStatus: order.status, toStatus: order.status, changedBy: actorId,
        reason: 'INSURANCE_SETTLED ' + itemId, createdAt: now,
      });
      const response: SettlementView = {
        id, orderItemId: itemId, conditionReportId: input.conditionReportId, unitId: item.unitId,
        decision: report.decision, amount: item.amount, currency: 'SYP', originalPaymentMethod: payment.paymentMethod,
        refundMethod: refund ? payment.paymentMethod : null, refundReference, settledAt: now.toISOString(),
      };
      const recorded = await manager.query<Array<{ id: string }>>(`
        INSERT INTO idempotency_keys(actor_user_id,idempotency_key,request_hash,response_status,response_body,created_at)
        VALUES ($1,$2,$3,200,$4::jsonb,$5) ON CONFLICT DO NOTHING RETURNING id
      `, [actorId, key, hash, JSON.stringify(response), now]);
      if (!recorded.length) throw new ConflictException('IDEMPOTENCY_KEY_REUSED');
      await manager.query('SELECT advance_customer_order($1)', [orderId]);
      if (this.activity) {
        await this.activity.record(manager, {
          actorId, action: 'INSURANCE_SETTLED', entityType: 'order', entityId: orderId,
        });
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId: order.userId, title: 'Insurance decision recorded',
          body: 'Your insurance decision was recorded.',
          notificationType: 'INSURANCE_SETTLED', referenceType: 'order', referenceId: orderId,
        }));
      }
      await this.recordClosure(manager, notices, orderId, actorId);
      return response;
    }).then(async (response) => {
      await this.notifications?.deliver(notices);
      return response;
    });
  }

  private async recordClosure(manager: EntityManager, notices: SavedNotification[], orderId: string, actorId: string) {
    const [closed] = await manager.query<Array<{ status: string; userId: string }>>(
      'SELECT status, user_id AS "userId" FROM orders WHERE id = $1', [orderId],
    );
    if (closed?.status !== 'CLOSED') return;
    if (this.activity) {
      await this.activity.record(manager, { actorId, action: 'ORDER_CLOSED', entityType: 'order', entityId: orderId });
    }
    if (this.notifications) {
      notices.push(await this.notifications.save(manager, {
        userId: closed.userId, title: 'Order closed', body: 'Your rental order is complete.',
        notificationType: 'ORDER_CLOSED', referenceType: 'order', referenceId: orderId,
      }));
    }
  }
}
