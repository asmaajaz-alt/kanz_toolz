import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { ActivityLogsService } from '../../../activity-logs/services/activity-logs.service';
import { EmployeeEntity } from '../../../employees/entities/employee.entity';
import { NotificationsService, SavedNotification } from '../../../notifications/services/notifications.service';
import { DeliveryAddressSnapshot, OrderEntity, OrderStatusHistoryEntity } from '../../../orders/entities/orders.entities';
import { UnitEntity } from '../../../units/entities/units.entities';
import { AddressEntity, UserEntity } from '../../../users/entities/users.entities';
import { CompanyLocationEntity, OrderTaskEntity } from '../../entities/delivery.entities';
import { ConditionReportsService } from '../../../condition-reports/services/condition-reports.service';
import { ConditionReportEntity } from '../../../condition-reports/entities/condition-reports.entities';
import { ReturnPickupDto, ReturnUnitDto, ReturnUnitEvidenceDto } from '../dto/return-unit.dto';
import { lockOutboundTasks } from '../../tasks/services/delivery-tasks.service';

@Injectable()
export class ReturnCustodyService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly reports: ConditionReportsService,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async assign(orderId: string, adminId: string, employeeId: string) {
    const notices: SavedNotification[] = [];
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      await this.requireRole(manager, adminId, 'ADMIN');
      if (!['RECEIVED', 'IN_RENTAL'].includes(order.status)) throw new ConflictException('RETURN_ORDER_NOT_ELIGIBLE');
      const employees = manager.getRepository(EmployeeEntity);
      const candidate = await employees.findOneBy({ id: employeeId });
      if (!candidate) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
      await this.requireRole(manager, candidate.userId, 'EMPLOYEE');
      const employee = await employees.findOne({
        where: { id: employeeId, userId: candidate.userId, isActive: true, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employee) throw new ConflictException('EMPLOYEE_NOT_ELIGIBLE');
      const outbound = await lockOutboundTasks(manager, orderId);
      this.requireHandover(outbound);
      const repository = manager.getRepository(OrderTaskEntity);
      const tasks = await repository.createQueryBuilder('task')
        .where('task.order_item_id IN (:...items) AND task.task_type = :type', {
          items: outbound.map(({ orderItemId }) => orderItemId), type: 'RETURN_PICKUP',
        }).orderBy('task.id', 'ASC').setLock('pessimistic_write').getMany();
      if (tasks.length !== outbound.length) throw new ConflictException('RETURN_TASKS_INCOMPLETE');
      const taskIds = tasks.map(({ id }) => id);
      if (tasks.every((task) => task.assignedEmployeeId === employee.id && task.assignedBy && task.assignedAt)) {
        return { orderId, employeeId: employee.id, taskIds };
      }
      if (tasks.some((task) => task.assignedEmployeeId || task.assignedBy || task.assignedAt || task.status !== 'PENDING')) {
        throw new ConflictException('RETURN_ASSIGNMENT_CONFLICT');
      }
      await repository.update(taskIds, { status: 'ASSIGNED', assignedEmployeeId: employee.id,
        assignedBy: adminId, assignedAt: new Date() });
      if (this.activity) {
        await this.activity.record(manager, {
          actorId: adminId, action: 'RETURN_ASSIGNED', entityType: 'order', entityId: orderId,
        });
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId: candidate.userId, title: 'Return assigned', body: 'A return pickup was assigned to you.',
          notificationType: 'RETURN_ASSIGNED', referenceType: 'order', referenceId: orderId,
        }));
      }
      return { orderId, employeeId: employee.id, taskIds };
    }).then(async (response) => {
      await this.notifications?.deliver(notices);
      return response;
    });
  }

  private async requireRole(manager: EntityManager, userId: string, role: 'ADMIN' | 'EMPLOYEE') {
    const user = await manager.getRepository(UserEntity).findOne({
      where: { id: userId, status: 'ACTIVE', deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
    });
    const [access] = await manager.query<Array<{ allowed: boolean }>>(`
      SELECT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND r.name = $2 AND ($2 <> 'EMPLOYEE' OR EXISTS (
          SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = r.id AND p.name = 'employee.task.update'
        ))) AND ($2 <> 'EMPLOYEE' OR NOT EXISTS (
          SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = $1 AND r.name IN ('ADMIN', 'SUPER_ADMIN')
        )) AS allowed
    `, [userId, role]);
    if (!user?.phoneVerifiedAt || !access.allowed) throw new ForbiddenException('RETURN_ACTOR_NOT_ELIGIBLE');
  }

  private requireHandover(outbound: OrderTaskEntity[]) {
    if (outbound.some((item) => item.status !== 'COMPLETED' || !item.completedAt)) {
      throw new ConflictException('SUCCESSFUL_HANDOVER_REQUIRED');
    }
  }
  record(taskId: string, userId: string, input: ReturnUnitDto | ReturnPickupDto, eventType: ReturnUnitEvidenceDto['eventType']) {
    const notices: SavedNotification[] = [];
    return this.dataSource.transaction(async (manager) => {
      const tasks = manager.getRepository(OrderTaskEntity);
      const [reference] = await manager.query<Array<{ orderId: string; unitId: string; itemId: string; addressId: string | null; snapshot: DeliveryAddressSnapshot | null }>>(`
        SELECT l.order_id AS "orderId", i.unit_id AS "unitId", i.id AS "itemId", l.delivery_address_id AS "addressId", l.delivery_address_snapshot AS snapshot
        FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id
        JOIN order_lines l ON l.id = i.order_line_id WHERE t.id = $1 AND t.task_type = 'RETURN_PICKUP'
      `, [taskId]);
      if (!reference) throw new NotFoundException('RETURN_TASK_NOT_FOUND');
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: reference.orderId }, lock: { mode: 'pessimistic_write' },
      });
      await this.requireRole(manager, userId, 'EMPLOYEE');
      const employee = await manager.getRepository(EmployeeEntity).findOne({
        where: { userId, isActive: true, deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
      });
      const task = await tasks.findOne({ where: { id: taskId }, lock: { mode: 'pessimistic_write' } });
      if (!employee || task?.assignedEmployeeId !== employee.id) throw new ForbiddenException('RETURN_TASK_NOT_ASSIGNED');
      const allowedStates = eventType === 'EMPLOYEE_RECEIVED'
        ? ['RECEIVED', 'IN_RENTAL', 'RETURNED', 'QUALITY_CHECKED', 'CLOSED'] : ['RECEIVED', 'IN_RENTAL'];
      if (!order || !allowedStates.includes(order.status) || task.taskType !== 'RETURN_PICKUP'
        || task.orderItemId !== reference.itemId || !task.assignedBy || !task.assignedAt) {
        throw new ConflictException('RETURN_TASK_NOT_ELIGIBLE');
      }
      const outbound = await lockOutboundTasks(manager, order.id);
      this.requireHandover(outbound);
      const delivered = outbound.find((item) => item.orderItemId === reference.itemId);
      if (reference.snapshot) {
        const { city, area, street } = reference.snapshot;
        if (!delivered || delivered.destinationCity !== city || delivered.destinationArea !== area
          || delivered.destinationLine !== street) throw new ConflictException('RETURN_ADDRESS_NOT_VERIFIED');
      } else {
        const address = reference.addressId && await manager.getRepository(AddressEntity).findOne({
          where: { id: reference.addressId, userId: order.userId }, lock: { mode: 'pessimistic_read' },
        });
        if (!address || delivered?.clientAddressId !== address.id) throw new ConflictException('RETURN_ADDRESS_NOT_VERIFIED');
      }
      if (reference.unitId !== input.unitId.toLowerCase()) throw new ConflictException('RETURN_UNIT_MISMATCH');
      const unit = await manager.getRepository(UnitEntity).findOne({
        where: { id: input.unitId }, lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('RETURN_UNIT_NOT_FOUND');
      const location = await manager.getRepository(CompanyLocationEntity).findOne({
        where: { id: input.companyLocationId, isActive: true }, lock: { mode: 'pessimistic_read' },
      });
      if (!location) throw new ConflictException('COMPANY_LOCATION_REQUIRED');
      const evidence = await manager.query<Array<{ eventType: string; employeeId: string; locationId: string }>>(`
        SELECT event_type AS "eventType", employee_id AS "employeeId", company_location_id AS "locationId" FROM return_unit_events WHERE task_id = $1
      `, [taskId]);
      if (evidence.some((event) => event.eventType === eventType)) throw new ConflictException('RETURN_EVENT_ALREADY_RECORDED');
      const inspection = 'inspection' in input ? input.inspection : undefined;
      let inspectionId: string | null = null;
      if (eventType === 'EMPLOYEE_RECEIVED') {
        const pickup = evidence.find((event) => event.eventType === 'PICKED_UP');
        if (task.status !== 'IN_PROGRESS' || pickup?.employeeId !== employee.id || pickup.locationId !== location.id) {
          throw new ConflictException('RETURN_PICKUP_REQUIRED');
        }
        const recorded = await manager.getRepository(ConditionReportEntity).findOneBy({
          orderItemId: task.orderItemId, stage: 'RETURN', pickupTaskId: task.id, employeeId: employee.id,
        });
        if (!recorded?.insuranceDecision || recorded.actorUserId !== userId) {
          throw new ConflictException('RETURN_INSPECTION_REQUIRED');
        }
        inspectionId = recorded.id;
      } else if (task.status !== 'ASSIGNED' || evidence.length) {
        throw new ConflictException('RETURN_PICKUP_CONFLICT');
      }
      if ((eventType === 'PICKED_UP' && !inspection) || (eventType === 'MISSING' && inspection !== undefined)) {
        throw new BadRequestException('RETURN_INSPECTION_OUTCOME_MISMATCH');
      }
      const [{ occurredAt }] = await manager.query<Array<{ occurredAt: Date }>>(`
        INSERT INTO return_unit_events (task_id, event_type, order_id, unit_id, employee_id, company_location_id, actor_user_id, inspection_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING occurred_at AS "occurredAt"
      `, [taskId, eventType, order.id, unit.id, task.assignedEmployeeId, location.id, userId, inspectionId]);
      if (eventType === 'PICKED_UP' && inspection) {
        await this.reports.recordReturn(manager, task, userId, inspection);
        await tasks.update(taskId, {
          status: 'IN_PROGRESS', startedAt: occurredAt, companyLocationId: location.id, clientAddressId: reference.addressId,
          originLabel: delivered.destinationLabel, originCity: delivered.destinationCity,
          originArea: delivered.destinationArea, originLine: delivered.destinationLine,
          destinationLabel: location.name, destinationCity: location.city, destinationArea: location.area,
          destinationLine: location.street,
        });
      }
      if (eventType === 'EMPLOYEE_RECEIVED') await tasks.update(taskId, { status: 'COMPLETED', completedAt: occurredAt });
      if (eventType !== 'MISSING') {
        await manager.getRepository(OrderStatusHistoryEntity).insert({
          orderId: order.id, fromStatus: order.status, toStatus: order.status, changedBy: userId,
          reason: eventType + ' ' + taskId, createdAt: occurredAt,
        });
      }
      if (eventType === 'PICKED_UP' && order.status === 'RECEIVED') {
        await manager.query('SELECT advance_customer_order($1, $2)', [order.id, userId]);
        await this.recordClosure(manager, notices, order.id, userId);
      }
      if (eventType === 'PICKED_UP') {
        if (this.activity) {
          await this.activity.record(manager, {
            actorId: userId, action: 'RETURN_PICKED_UP', entityType: 'order', entityId: order.id,
          });
        }
        if (this.notifications) {
          notices.push(await this.notifications.save(manager, {
            userId: order.userId, title: 'Return picked up', body: 'Your return pickup was recorded.',
            notificationType: 'RETURN_PICKED_UP', referenceType: 'order', referenceId: order.id,
          }));
        }
      }
      return { taskId, orderId: order.id, unitId: unit.id, employeeId: task.assignedEmployeeId, actorUserId: userId,
        companyLocationId: location.id, eventType, occurredAt };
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
