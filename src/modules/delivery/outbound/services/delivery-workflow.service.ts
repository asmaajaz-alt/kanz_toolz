import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { LedgerEntryEntity } from '../../../finance/entities/finance.entities';
import { DeliveryAddressSnapshot, OrderEntity, OrderStatusHistoryEntity } from '../../../orders/entities/orders.entities';
import { CashRemittanceEntity, PaymentEntity } from '../../../payments/entities/payments.entities';
import { AddressEntity, UserEntity } from '../../../users/entities/users.entities';
import { EmployeeEntity } from '../../../employees/entities/employee.entity';
import { CompanyLocationEntity, OrderTaskEntity } from '../../entities/delivery.entities';
import { DeliveryZonesService } from '../../zones/services/delivery-zones.service';
import { HandoverOrderDto } from '../dto/delivery-workflow.dto';
import { ActivityLogsService } from '../../../activity-logs/services/activity-logs.service';
import { NotificationsService, SavedNotification } from '../../../notifications/services/notifications.service';
import { lockOutboundTasks } from '../../tasks/services/delivery-tasks.service';

@Injectable()
export class DeliveryWorkflowService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly zones: DeliveryZonesService,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  dispatch(orderId: string, userId: string, companyLocationId: string) {
    const notices: SavedNotification[] = [];
    return this.operate(orderId, userId, 'ASSIGNED', notices, async (manager, order, tasks, _employee, now) => {
      const company = await manager.getRepository(CompanyLocationEntity).findOne({
        where: { id: companyLocationId, isActive: true }, lock: { mode: 'pessimistic_read' },
      });
      if (!company) throw new ConflictException('COMPANY_ORIGIN_REQUIRED');
      const routes = await manager.query<Array<{ addressId: string | null; snapshot: DeliveryAddressSnapshot | null; validUnits: boolean; inspected: boolean }>>(`
        SELECT l.delivery_address_id AS "addressId", l.delivery_address_snapshot AS snapshot,
          bool_and(EXISTS (SELECT 1 FROM condition_reports c WHERE c.order_item_id = i.id AND c.stage = 'PRE_DELIVERY')) AS inspected,
          bool_and(u.shipment_status = 'RECEIVED') AS "validUnits"
        FROM order_lines l JOIN order_items i ON i.order_line_id = l.id JOIN units u ON u.id = i.unit_id
        WHERE l.order_id = $1 GROUP BY l.delivery_address_id, l.delivery_address_snapshot
      `, [order.id]);
      if (routes.length !== 1) throw new ConflictException('CUSTOMER_DESTINATION_REQUIRED');
      const [route] = routes;
      if (!route.validUnits) throw new ConflictException('COMPANY_CUSTODY_REQUIRED');
      if (route.snapshot && !route.inspected) throw new ConflictException('PRE_DELIVERY_INSPECTION_REQUIRED');
      const address = route.snapshot ?? (route.addressId && await manager.getRepository(AddressEntity).findOne({
        where: { id: route.addressId, userId: order.userId }, lock: { mode: 'pessimistic_read' },
      }));
      if (!address) throw new ConflictException('CUSTOMER_DESTINATION_REQUIRED');
      const zone = await this.zones.resolveAddress(address.city, address.area, manager);
      if (zone.id !== order.deliveryZoneId) throw new ConflictException('DELIVERY_ZONE_CHANGED');
      await manager.getRepository(OrderTaskEntity).update(tasks.map(({ id }) => id), {
        companyLocationId: company.id, clientAddressId: route.addressId,
        originLabel: company.name, originCity: company.city, originArea: company.area, originLine: company.street,
        destinationLabel: address.label, destinationCity: address.city, destinationArea: address.area,
        destinationLine: address.street, status: 'IN_PROGRESS', startedAt: now,
      });
    }).then(async (result) => {
      await this.notifications?.deliver(notices);
      return result;
    });
  }

  handover(orderId: string, userId: string, input: HandoverOrderDto) {
    const notices: SavedNotification[] = [];
    return this.operate(orderId, userId, 'SENT', notices, async (manager, order, tasks, employee, now) => {
      const snapshotBacked = order.quoteId !== null && tasks.every((task) => task.clientAddressId === null);
      if (tasks.some((task) => !task.startedAt || !task.companyLocationId
        || (snapshotBacked ? !task.destinationCity || !task.destinationArea : !task.clientAddressId))) {
        throw new ConflictException('DISPATCH_EVIDENCE_REQUIRED');
      }
      const payments = manager.getRepository(PaymentEntity);
      const payment = await payments.findOne({
        where: { orderId: order.id }, lock: { mode: 'pessimistic_write' },
      });
      if (!payment || payment.userId !== order.userId || payment.amount !== order.totalAmount
        || payment.currency !== 'SYP' || order.currency !== 'SYP') {
        throw new ConflictException('PAYMENT_ORDER_MISMATCH');
      }
      if (payment.paymentMethod === 'CASH') {
        if (payment.status !== 'PENDING' || input.cashPaymentReceived !== true || input.currency !== 'SYP'
          || input.amount == null || Number(input.amount) !== Number(payment.amount)) {
          throw new ConflictException('FULL_CASH_COLLECTION_REQUIRED');
        }
        await manager.getRepository(CashRemittanceEntity).insert({
          paymentId: payment.id, employeeId: employee.id, orderTaskId: tasks[0].id,
          amount: payment.amount, receivedAt: now,
        });
        await manager.getRepository(LedgerEntryEntity).insert({
          orderId: order.id, paymentId: payment.id, entryType: 'CHECKOUT_PAYMENT_COLLECTED',
          amount: payment.amount, currency: 'SYP', description: 'Cash collected at customer handover', createdBy: userId,
        });
        await payments.update(payment.id, { status: 'PAID', paidAt: now, updatedAt: now });
        if (this.activity) {
          await this.activity.record(manager, {
            actorId: userId, action: 'PAYMENT_CONFIRMED', entityType: 'payment', entityId: payment.id,
          });
        }
        if (this.notifications) {
          notices.push(await this.notifications.save(manager, {
            userId: order.userId, title: 'Payment confirmed', body: 'Your cash payment was collected.',
            notificationType: 'PAYMENT_CONFIRMED', referenceType: 'payment', referenceId: payment.id,
          }));
        }
      } else if (snapshotBacked && payment.status !== 'PAID') {
        throw new ConflictException('ONLINE_PAYMENT_REQUIRED');
      } else if (input.cashPaymentReceived !== undefined || input.amount !== undefined || input.currency !== undefined) {
        throw new ConflictException('CASH_COLLECTION_NOT_APPLICABLE');
      }
      await manager.getRepository(OrderTaskEntity).update(tasks.map(({ id }) => id), {
        status: 'COMPLETED', completedAt: now,
      });
    }).then(async (result) => {
      await this.notifications?.deliver(notices);
      return result;
    });
  }

  private operate(
    orderId: string,
    userId: string,
    from: 'ASSIGNED' | 'SENT',
    notices: SavedNotification[],
    apply: (manager: EntityManager, order: OrderEntity, tasks: OrderTaskEntity[],
      employee: EmployeeEntity, now: Date) => Promise<void>,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrderEntity);
      const order = await orders.findOne({ where: { id: orderId }, lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      const user = await manager.getRepository(UserEntity).findOne({
        where: { id: userId, status: 'ACTIVE', deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
      });
      const employee = await manager.getRepository(EmployeeEntity).findOne({
        where: { userId, isActive: true, deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
      });
      if (!user?.phoneVerifiedAt || !employee) throw new ForbiddenException('EMPLOYEE_NOT_ELIGIBLE');
      const tasks = await lockOutboundTasks(manager, orderId);
      if (tasks.some((task) => task.assignedEmployeeId !== employee.id)) {
        throw new ForbiddenException('OUTBOUND_TASK_NOT_ASSIGNED');
      }
      if (order.technicianRequested) {
        const [{ completed }] = await manager.query<Array<{ completed: boolean }>>(`
          SELECT EXISTS (
            SELECT 1 FROM technician_reservations r
            JOIN technician_visit_evidence e ON e.reservation_id = r.id
              AND e.order_id = r.order_id AND e.technician_id = r.technician_id
            WHERE r.order_id = $1 AND r.status = 'COMPLETED' AND e.outcome = 'COMPLETED'
          ) AS completed
        `, [order.id]);
        if (!completed) throw new ConflictException('TECHNICIAN_COMPLETION_UNAVAILABLE');
      }
      const taskStatus = from === 'ASSIGNED' ? 'ASSIGNED' : 'IN_PROGRESS';
      if (order.status !== from || tasks.some((task) => task.status !== taskStatus
        || !task.assignedBy || !task.assignedAt)) {
        throw new ConflictException('OUTBOUND_TRANSITION_CONFLICT');
      }
      const now = new Date();
      const status = from === 'ASSIGNED' ? 'SENT' : 'RECEIVED';
      await apply(manager, order, tasks, employee, now);
      await orders.update(order.id, { status, updatedAt: now });
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId: order.id, fromStatus: from, toStatus: status, changedBy: userId, createdAt: now,
      });
      const action = status === 'SENT' ? 'ORDER_DISPATCHED' : 'ORDER_HANDED_OVER';
      if (this.activity) {
        await this.activity.record(manager, { actorId: userId, action, entityType: 'order', entityId: order.id });
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId: order.userId,
          title: status === 'SENT' ? 'Order dispatched' : 'Rental started',
          body: status === 'SENT' ? 'Your order is on the way.' : 'Your tools were handed over.',
          notificationType: action, referenceType: 'order', referenceId: order.id,
        }));
      }
      return { orderId, status, taskIds: tasks.map(({ id }) => id) };
    });
  }
}
