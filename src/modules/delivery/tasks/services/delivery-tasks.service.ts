import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { cursorPage, parseCursor } from '../../../../common/pagination/cursor-pagination';
import { paymentMethods, paymentStatuses } from '../../../../database/enums';
import { ActivityLogsService } from '../../../activity-logs/services/activity-logs.service';
import { EmployeeEntity } from '../../../employees/entities/employee.entity';
import { NotificationsService, SavedNotification } from '../../../notifications/services/notifications.service';
import { DeliveryAddressSnapshot, OrderEntity, OrderStatusHistoryEntity } from '../../../orders/entities/orders.entities';
import { UserEntity } from '../../../users/entities/users.entities';
import { AdminDeliveryTaskQuery } from '../dto/delivery-task.dto';
import { OrderTaskEntity } from '../../entities/delivery.entities';

const taskView = `
  t.id, ol.order_id AS "orderId", t.order_item_id AS "orderItemId", oi.unit_id AS "unitId",
  t.task_type AS "taskType", t.status, t.assigned_employee_id AS "assignedEmployeeId",
  t.assigned_by AS "assignedBy", t.assigned_at AS "assignedAt", t.scheduled_at AS "scheduledAt",
  t.started_at AS "startedAt", t.completed_at AS "completedAt", t.created_at AS "createdAt"
`;
const taskRelations = `
  FROM order_tasks t
  JOIN order_items oi ON oi.id = t.order_item_id
  JOIN order_lines ol ON ol.id = oi.order_line_id
`;
const employeeTaskView = `,
  CASE WHEN p.status = 'PAID' THEN 0
    WHEN p.status = 'PENDING' THEN p.amount - COALESCE(f.amount, 0) END AS "amountDue",
  p.payment_method AS "paymentMethod", p.status AS "paymentStatus",
  o.order_number AS "orderNumber", u.title AS "unitTitle"
`;
const employeeTaskRelations = `
  ${taskRelations}
  JOIN orders o ON o.id = ol.order_id
  JOIN units u ON u.id = oi.unit_id
  LEFT JOIN payments p ON p.order_id = o.id
  LEFT JOIN technician_failed_fee_decisions f ON f.payment_id = p.id
`;
const activeAssignee = `
  EXISTS (SELECT 1 FROM employees e
    WHERE e.id = t.assigned_employee_id AND e.user_id = $1 AND e.is_active AND e.deleted_at IS NULL)
`;

export type DeliveryTaskView = Pick<OrderTaskEntity,
  'id' | 'orderItemId' | 'taskType' | 'status' | 'assignedEmployeeId' | 'assignedBy' | 'assignedAt'
  | 'scheduledAt' | 'startedAt' | 'completedAt' | 'createdAt'> & { orderId: string; unitId: string };

export type EmployeeDeliveryTaskView = DeliveryTaskView & {
  amountDue: string | null;
  paymentMethod: (typeof paymentMethods)[number] | null;
  paymentStatus: (typeof paymentStatuses)[number] | null;
  orderNumber: string;
  unitTitle: string | null;
};

type DeliveryTaskDetail = DeliveryTaskView & {
  deliveryAddressSnapshot: DeliveryAddressSnapshot | null;
};
export type EmployeeDeliveryTaskDetail = EmployeeDeliveryTaskView & {
  deliveryAddressSnapshot: DeliveryAddressSnapshot | null;
};

@Injectable()
export class DeliveryTasksService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private async requireEmployee(userId: string) {
    const active = await this.dataSource.getRepository(EmployeeEntity).existsBy({
      userId, isActive: true, deletedAt: IsNull(),
    });
    if (!active) throw new ForbiddenException('EMPLOYEE_PROFILE_REQUIRED');
  }

  async list(query: AdminDeliveryTaskQuery, userId: string): Promise<{
    items: EmployeeDeliveryTaskView[]; nextCursor: string | null;
  }>;
  async list(query: AdminDeliveryTaskQuery, userId?: undefined): Promise<{
    items: DeliveryTaskView[]; nextCursor: string | null;
  }>;
  async list(query: AdminDeliveryTaskQuery, userId?: string): Promise<{
    items: (DeliveryTaskView | EmployeeDeliveryTaskView)[]; nextCursor: string | null;
  }> {
    if (userId) await this.requireEmployee(userId);
    const cursor = parseCursor(query.cursor);
    const rows = await this.dataSource.query<(DeliveryTaskView | EmployeeDeliveryTaskView)[]>(`
      SELECT ${taskView}${userId ? employeeTaskView : ''} ${userId ? employeeTaskRelations : taskRelations}
      WHERE ($1::uuid IS NULL OR ${activeAssignee})
        AND ($2::text IS NULL OR t.task_type::text = $2)
        AND ($3::text IS NULL OR t.status::text = $3)
        AND ($4::text IS NULL OR (t.assigned_employee_id IS NOT NULL) = ($4 = 'assigned'))
        AND ($5::uuid IS NULL OR (t.created_at, t.id) < (
          SELECT anchor.created_at, anchor.id FROM order_tasks anchor WHERE anchor.id = $5
        ))
      ORDER BY t.created_at DESC, t.id DESC LIMIT $6
    `, [userId ?? null, query.taskType ?? null, query.status ?? null, query.assignment ?? null,
      cursor?.id ?? null, query.pageSize + 1]);
    return cursorPage(rows, query.pageSize);
  }

  async detail(taskId: string, userId: string): Promise<EmployeeDeliveryTaskDetail>;
  async detail(taskId: string, userId?: undefined): Promise<DeliveryTaskDetail>;
  async detail(taskId: string, userId?: string): Promise<DeliveryTaskDetail | EmployeeDeliveryTaskDetail> {
    if (userId) await this.requireEmployee(userId);
    const [task] = await this.dataSource.query<Array<DeliveryTaskDetail | EmployeeDeliveryTaskDetail>>(`
      SELECT ${taskView}${userId ? employeeTaskView : ''},
        ol.delivery_address_snapshot AS "deliveryAddressSnapshot" ${userId ? employeeTaskRelations : taskRelations}
      WHERE t.id = $2 AND ($1::uuid IS NULL OR ${activeAssignee})
    `, [userId ?? null, taskId]);
    if (!task) throw new NotFoundException('DELIVERY_TASK_NOT_FOUND');
    return task;
  }

  async assignOutbound(orderId: string, employeeId: string, adminId: string) {
    const notices: SavedNotification[] = [];
    return this.dataSource.transaction(async (manager) => {
      // Acquire locks in order, then employee account, employee profile, and outbound tasks.
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('ORDER_NOT_FOUND');
      if (order.status !== 'PENDING' && order.status !== 'ASSIGNED') throw new ConflictException('ORDER_NOT_ASSIGNABLE');

      const employees = manager.getRepository(EmployeeEntity);
      const candidate = await employees.findOneBy({ id: employeeId });
      if (!candidate) throw new NotFoundException('EMPLOYEE_NOT_FOUND');
      const user = await manager.getRepository(UserEntity).findOne({
        where: { id: candidate.userId }, lock: { mode: 'pessimistic_write' },
      });
      const employee = await employees.findOne({
        where: { id: employeeId }, lock: { mode: 'pessimistic_write' },
      });
      const [eligibility] = await manager.query<Array<{ eligible: boolean }>>(`
        SELECT EXISTS (
          SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          JOIN role_permissions rp ON rp.role_id = r.id
          JOIN permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = $1 AND r.name = 'EMPLOYEE' AND p.name = 'employee.task.update'
        ) AND NOT EXISTS (
          SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = $1 AND r.name IN ('ADMIN', 'SUPER_ADMIN')
        ) AS eligible
      `, [candidate.userId]);
      if (!user || user.status !== 'ACTIVE' || user.deletedAt || !user.phoneVerifiedAt
        || !employee?.isActive || employee.deletedAt || employee.userId !== user.id || !eligibility.eligible) {
        throw new ConflictException('EMPLOYEE_NOT_ELIGIBLE');
      }

      const assignedAt = new Date();
      const tasks = await lockOutboundTasks(manager, orderId);
      const taskIds = tasks.map((task) => task.id);
      if (tasks.some((task) => task.assignedEmployeeId !== null)) {
        if (!tasks.every((task) => task.assignedEmployeeId === employeeId && task.status === 'ASSIGNED'
          && task.assignedBy && task.assignedAt)) {
          throw new ConflictException('OUTBOUND_ASSIGNMENT_EXISTS');
        }
        if (order.status === 'ASSIGNED') return { orderId, employeeId, taskIds };
      } else {
        if (order.status !== 'PENDING' || tasks.some((task) => task.status !== 'PENDING')) {
          throw new ConflictException('OUTBOUND_TASK_NOT_ASSIGNABLE');
        }
        await manager.query(`
          UPDATE order_tasks SET assigned_employee_id = $1, assigned_by = $2,
            assigned_at = $4, updated_at = $4, status = 'ASSIGNED'
          WHERE id = ANY($3::uuid[])
        `, [employeeId, adminId, taskIds, assignedAt]);
      }
      await manager.getRepository(OrderEntity).update(orderId, { status: 'ASSIGNED', updatedAt: new Date() });
      await manager.getRepository(OrderStatusHistoryEntity).insert({
        orderId, fromStatus: 'PENDING', toStatus: 'ASSIGNED', changedBy: adminId, createdAt: assignedAt,
      });
      if (this.activity) {
        await this.activity.record(manager, {
          actorId: adminId, action: 'ORDER_ASSIGNED', entityType: 'order', entityId: orderId,
        });
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId: candidate.userId, title: 'Delivery assigned', body: 'A delivery was assigned to you.',
          notificationType: 'ORDER_ASSIGNED', referenceType: 'order', referenceId: orderId,
        }));
      }
      return { orderId, employeeId, taskIds };
    }).then(async (response) => {
      await this.notifications?.deliver(notices);
      return response;
    });
  }
}

export async function lockOutboundTasks(manager: EntityManager, orderId: string): Promise<OrderTaskEntity[]> {
  const tasks = await manager.getRepository(OrderTaskEntity).createQueryBuilder('task')
    .innerJoin('order_items', 'item', 'item.id = task.order_item_id')
    .innerJoin('order_lines', 'line', 'line.id = item.order_line_id')
    .where('line.order_id = :orderId AND task.task_type = :type', { orderId, type: 'DELIVERY_TO_CLIENT' })
    .orderBy('task.id', 'ASC').setLock('pessimistic_write', undefined, ['task']).getMany();
  const [{ count }] = await manager.query<Array<{ count: number }>>(`
    SELECT count(*)::int AS count FROM order_items oi
    JOIN order_lines ol ON ol.id = oi.order_line_id WHERE ol.order_id = $1
  `, [orderId]);
  if (!tasks.length || tasks.length !== count) throw new ConflictException('OUTBOUND_TASKS_INCOMPLETE');
  return tasks;
}
