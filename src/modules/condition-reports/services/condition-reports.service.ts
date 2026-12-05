import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { OrderEntity, OrderItemEntity, OrderLineEntity } from '../../orders/entities/orders.entities';
import { OrderTaskEntity } from '../../delivery/entities/delivery.entities';
import { EmployeeEntity } from '../../employees/entities/employee.entity';
import { UnitEntity } from '../../units/entities/units.entities';
import { UserEntity } from '../../users/entities/users.entities';
import { ConditionFindingsDto, CreateConditionReportDto, ReturnInspectionDto } from '../dto/condition-report.dto';
import { ConditionReportEntity } from '../entities/condition-reports.entities';

@Injectable()
export class ConditionReportsService {
  constructor(private readonly dataSource: DataSource) {}

  async create(orderId: string, itemId: string, actorId: string, input: CreateConditionReportDto) {
    const { damageFindings, missingComponents } = this.findings(input);
    return this.dataSource.transaction(async (manager) => {
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId }, lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('ORDER_ITEM_NOT_FOUND');
      const employeeId = await this.authorize(manager, actorId, 'create');
      const item = await manager.getRepository(OrderItemEntity).findOneBy({ id: itemId });
      const line = item && await manager.getRepository(OrderLineEntity).findOneBy({ id: item.orderLineId, orderId });
      if (!item || !line) throw new NotFoundException('ORDER_ITEM_NOT_FOUND');
      const task = await manager.getRepository(OrderTaskEntity).findOne({
        where: { orderItemId: item.id, taskType: 'DELIVERY_TO_CLIENT' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employeeId || task?.assignedEmployeeId !== employeeId || !task.assignedBy || !task.assignedAt) {
        throw new ForbiddenException('INSPECTION_TASK_NOT_ASSIGNED');
      }

      const unit = await manager.getRepository(UnitEntity).findOne({
        where: { id: item.unitId }, lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('INSPECTION_UNIT_NOT_FOUND');
      if (order.status !== 'ASSIGNED' || task.status !== 'ASSIGNED' || task.startedAt
        || unit.shipmentStatus !== 'RECEIVED' || !unit.companyReceivedAt) {
        throw new ConflictException('PRE_DELIVERY_CUSTODY_REQUIRED');
      }

      const reports = manager.getRepository(ConditionReportEntity);
      if (await reports.existsBy({ orderItemId: item.id, stage: input.stage })) {
        throw new ConflictException('CONDITION_REPORT_ALREADY_EXISTS');
      }
      const now = new Date();
      const report = await reports.save(reports.create({
        orderItemId: item.id, employeeId, actorUserId: actorId, stage: input.stage,
        conditionGrade: input.conditionGrade, damageFindings, missingComponents,
        notes: input.notes?.trim() || null, conditionDescription: input.conditionDescription?.trim() || null, inspectedAt: now, createdAt: now,
        pickupTaskId: null, insuranceDecision: null,
      }));
      return { ...report, orderId, unitId: unit.id, evidence: [] };
    });
  }

  async recordReturn(manager: EntityManager, task: OrderTaskEntity, actorId: string, input: ReturnInspectionDto) {
    const employeeId = await this.authorize(manager, actorId, 'create');
    if (!employeeId || employeeId !== task.assignedEmployeeId) throw new ForbiddenException('INSPECTION_TASK_NOT_ASSIGNED');
    const reports = manager.getRepository(ConditionReportEntity);
    if (await reports.existsBy({ orderItemId: task.orderItemId, stage: 'RETURN' })) {
      throw new ConflictException('CONDITION_REPORT_ALREADY_EXISTS');
    }
    const inspectedAt = new Date();
    return reports.save(reports.create({
      ...this.findings(input), orderItemId: task.orderItemId, employeeId, actorUserId: actorId,
      stage: 'RETURN', conditionGrade: input.conditionGrade, insuranceDecision: input.insuranceDecision,
      notes: input.notes?.trim() || null, conditionDescription: input.conditionDescription?.trim() || null, inspectedAt, createdAt: inspectedAt, pickupTaskId: task.id,
    }));
  }

  private findings(input: ConditionFindingsDto) {
    const damageFindings = (input.damageFindings ?? []).map((text) => text.trim());
    const missingComponents = (input.missingComponents ?? []).map((text) => text.trim());
    if ([...damageFindings, ...missingComponents].some((text) => !text)
      || (input.conditionGrade === 'GOOD' && (damageFindings.length || missingComponents.length))
      || (input.conditionGrade === 'DAMAGED' && !damageFindings.length) ) {
      throw new BadRequestException('CONDITION_FINDINGS_CONFLICT');
    }
    return { damageFindings, missingComponents };
  }

  async list(orderId: string, actorId: string) {
    return this.dataSource.transaction(async (manager) => {
      const employeeId = await this.authorize(manager, actorId, 'read');
      if (!await manager.getRepository(OrderEntity).existsBy({ id: orderId })) {
        throw new NotFoundException('ORDER_NOT_FOUND');
      }
      const rows = await this.readScoped(manager, employeeId, orderId, null);
      if (employeeId && !rows.length) {
        const [access] = await manager.query<Array<{ allowed: boolean }>>(`
          SELECT EXISTS (SELECT 1 FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id
            JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $1
            AND t.assigned_employee_id = $2) AS allowed
        `, [orderId, employeeId]);
        if (!access.allowed) throw new NotFoundException('ORDER_NOT_FOUND');
      }
      return rows;
    });
  }

  async detail(reportId: string, actorId: string) {
    return this.dataSource.transaction(async (manager) => {
      const employeeId = await this.authorize(manager, actorId, 'read');
      const [report] = await this.readScoped(manager, employeeId, null, reportId);
      if (!report) throw new NotFoundException('CONDITION_REPORT_NOT_FOUND');
      return report;
    });
  }

  private readScoped(manager: EntityManager, employeeId: string | null, orderId: string | null, id: string | null) {
    return manager.query<Array<ConditionReportEntity & { orderId: string; unitId: string; evidence: unknown[] }>>(`
      SELECT r.id, r.order_item_id AS "orderItemId", l.order_id AS "orderId", i.unit_id AS "unitId",
        r.employee_id AS "employeeId", r.actor_user_id AS "actorUserId", r.stage,
        r.condition_grade AS "conditionGrade", r.condition_description AS "conditionDescription", r.notes, r.damage_findings AS "damageFindings",
        r.missing_components AS "missingComponents", r.pickup_task_id AS "pickupTaskId", r.insurance_decision AS "insuranceDecision",
        r.inspected_at AS "inspectedAt", r.created_at AS "createdAt",
        COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', m.id, 'mimeType', m.mime_type, 'fileSize', m.file_size::text,
          'uploadedBy', m.uploaded_by, 'createdAt', m.created_at
        ) ORDER BY m.created_at, m.id)
        FROM condition_report_media rm JOIN media m ON m.id = rm.media_id WHERE rm.report_id = r.id), '[]') AS evidence
      FROM condition_reports r JOIN order_items i ON i.id = r.order_item_id
      JOIN order_lines l ON l.id = i.order_line_id
      WHERE ($1::uuid IS NULL OR l.order_id = $1) AND ($2::uuid IS NULL OR r.id = $2)
        AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM order_tasks t
          WHERE t.order_item_id = i.id AND t.assigned_employee_id = $3
            AND ((r.stage = 'RETURN' AND t.task_type = 'RETURN_PICKUP')
              OR (r.stage = 'PRE_DELIVERY' AND t.task_type = 'DELIVERY_TO_CLIENT'))))
      ORDER BY r.inspected_at, r.id
    `, [orderId, id, employeeId]);
  }

  private async authorize(manager: EntityManager, actorId: string, action: 'create' | 'read'): Promise<string | null> {
    const user = await manager.getRepository(UserEntity).findOne({
      where: { id: actorId, status: 'ACTIVE', deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
    });
    if (!user?.phoneVerifiedAt) throw new ForbiddenException('INSPECTION_ACTOR_NOT_ELIGIBLE');
    const grants = await manager.query<Array<{ name: string }>>(`
      SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1 AND p.name = $2
    `, [actorId, 'condition_report.' + action]);
    if (action === 'read' && grants.some(({ name }) => name === 'ADMIN')) return null;
    const employee = await manager.getRepository(EmployeeEntity).findOne({
      where: { userId: actorId, isActive: true, deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' },
    });
    if (!employee || !grants.some(({ name }) => name === 'EMPLOYEE')) {
      throw new ForbiddenException('INSPECTION_PERMISSION_REQUIRED');
    }
    return employee.id;
  }
}
