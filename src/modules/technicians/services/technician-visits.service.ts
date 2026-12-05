import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import { ActivityLogsService } from '../../activity-logs/services/activity-logs.service';
import { NotificationsService, SavedNotification } from '../../notifications/services/notifications.service';
import { OrderEntity } from '../../orders/entities/orders.entities';
import { PaymentEntity } from '../../payments/entities/payments.entities';
import { TechnicianReservationEntity } from '../entities/technicians.entities';
import { readFailedFeeDecision, readTechnicianRefund, recordFailedFeeDecision, refundFailedTechnicianVisit } from '../technician-refunds';

export const technicianOutcomes = ['COMPLETED', 'UNABLE_TO_COMPLETE'] as const;
export type Outcome = (typeof technicianOutcomes)[number];

const evidenceFields = 'outcome, submitted_at AS "submittedAt"';
export interface Evidence {
  outcome: Outcome;
  submittedAt: Date;
}

const eligibleTechnicians = `
  FROM technicians t JOIN employees e ON e.id = t.employee_id JOIN users u ON u.id = e.user_id
  WHERE t.is_active AND e.is_active AND e.deleted_at IS NULL
    AND u.status = 'ACTIVE' AND u.deleted_at IS NULL AND u.phone_verified_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles role ON role.id = ur.role_id
      WHERE ur.user_id = u.id AND role.name = 'EMPLOYEE')
`;

@Injectable()
export class TechnicianVisitsService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly activity?: ActivityLogsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async review(orderId: string) {
    const manager = this.dataSource.manager;
    const visit = await manager.getRepository(TechnicianReservationEntity).findOneBy({ orderId });
    if (!visit) throw new NotFoundException('TECHNICIAN_VISIT_NOT_FOUND');
    const [history, evidence, refund, feeDecision] = await Promise.all([
      manager.query(`
        SELECT previous_technician_id AS "previousTechnicianId", technician_id AS "technicianId",
          assigned_by AS "assignedBy", assigned_at AS "assignedAt"
        FROM technician_assignment_history WHERE reservation_id = $1 ORDER BY assigned_at, id
      `, [visit.id]),
      this.evidence(manager, visit.id),
      readTechnicianRefund(manager, visit.id),
      readFailedFeeDecision(manager, visit.id),
    ]);
    const { id, technicianId, assignedBy, assignedAt, startsAt, endsAt, status, fee } = visit;
    return { id, orderId: visit.orderId, technicianId, assignedBy, assignedAt, startsAt, endsAt, status, fee, history, evidence, refund, feeDecision };
  }

  async assign(orderId: string, technicianId: string, actorId: string) {
    const notices: SavedNotification[] = [];
    try {
      const result = await this.inVisitTransaction(orderId, async (manager, _order, visit) => {
        if (await this.evidence(manager, visit.id) || !['PENDING', 'CONFIRMED'].includes(visit.status)) {
          throw new ConflictException('TECHNICIAN_VISIT_NOT_ASSIGNABLE');
        }
        const [candidate] = await manager.query<Array<{ id: string; userId: string }>>(`
          SELECT t.id, u.id AS "userId" ${eligibleTechnicians} AND t.id = $1 FOR SHARE OF t, e, u
        `, [technicianId]);
        if (!candidate) throw new ConflictException('TECHNICIAN_NOT_ELIGIBLE');
        if (visit.status === 'CONFIRMED' && visit.technicianId === candidate.id && visit.assignedAt && visit.assignedBy) {
          return { orderId: visit.orderId, technicianId: candidate.id, assignedAt: visit.assignedAt, status: 'CONFIRMED' };
        }
        const [{ assignedAt }] = await manager.query<Array<{ assignedAt: Date }>>(`
          WITH assignment AS (
            UPDATE technician_reservations SET technician_id = $2, assigned_by = $3,
              assigned_at = clock_timestamp(), updated_at = clock_timestamp(), status = 'CONFIRMED'
            WHERE id = $1 RETURNING assigned_at
          )
          INSERT INTO technician_assignment_history
            (reservation_id, technician_id, assigned_by, previous_technician_id, assigned_at)
          SELECT $1, $2, $3, $4, assigned_at FROM assignment RETURNING assigned_at AS "assignedAt"
        `, [visit.id, candidate.id, actorId, visit.technicianId]);
        if (this.activity) {
          await this.activity.record(manager, {
            actorId, action: 'TECHNICIAN_ASSIGNED', entityType: 'order', entityId: visit.orderId,
          });
        }
        if (this.notifications) {
          notices.push(await this.notifications.save(manager, {
            userId: candidate.userId, title: 'Technician visit assigned',
            body: 'A technician visit was assigned to you.',
            notificationType: 'TECHNICIAN_ASSIGNED', referenceType: 'order', referenceId: visit.orderId,
          }));
        }
        return { orderId: visit.orderId, technicianId: candidate.id, assignedAt, status: 'CONFIRMED' };
      });
      await this.notifications?.deliver(notices);
      return result;
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { constraint?: string }).constraint === 'technician_confirmed_windows') {
        throw new ConflictException('TECHNICIAN_WINDOW_CONFLICT');
      }
      throw error;
    }
  }

  async detail(orderId: string, userId: string) {
    const [visit] = await this.dataSource.query(`
      SELECT r.order_id AS "orderId", r.starts_at AS "startsAt", r.ends_at AS "endsAt", r.status,
        v.outcome, v.submitted_at AS "submittedAt", destination.address
      FROM technician_reservations r
      LEFT JOIN technician_visit_evidence v ON v.reservation_id = r.id
      LEFT JOIN LATERAL (
        SELECT COALESCE(l.delivery_address_snapshot - 'id', jsonb_build_object(
          'recipientName', a.recipient_name, 'recipientPhone', a.recipient_phone, 'city', a.city,
          'area', a.area, 'street', a.street, 'building', a.building, 'floor', a.floor,
          'apartment', a.apartment, 'additionalDirections', a.additional_directions
        )) AS address
        FROM order_lines l JOIN orders o ON o.id = l.order_id
        LEFT JOIN addresses a ON a.id = l.delivery_address_id AND a.user_id = o.user_id
        WHERE l.order_id = r.order_id ORDER BY l.id LIMIT 1
      ) destination ON true
      WHERE r.order_id = $1 AND r.technician_id IN (SELECT t.id ${eligibleTechnicians} AND u.id = $2)
    `, [orderId, userId]) as unknown[];
    if (!visit) throw new NotFoundException('TECHNICIAN_VISIT_NOT_FOUND');
    return visit;
  }

  complete(orderId: string, userId: string, outcome: Outcome) {
    const notices: SavedNotification[] = [];
    return this.inVisitTransaction(orderId, async (manager, order, visit) => {
      const [technician] = await manager.query<Array<{ id: string }>>(`
        SELECT t.id ${eligibleTechnicians} AND u.id = $1 AND t.id = $2 FOR SHARE OF t, e, u
      `, [userId, visit.technicianId]);
      if (!technician) throw new NotFoundException('TECHNICIAN_VISIT_NOT_FOUND');

      const existing = await this.evidence(manager, visit.id);
      if (existing) {
        if (existing.outcome !== outcome) throw new ConflictException('TECHNICIAN_OUTCOME_ALREADY_RECORDED');
        return { ...existing, feeDecision: await readFailedFeeDecision(manager, visit.id) };
      }
      if (visit.status !== 'CONFIRMED' || !visit.assignedBy || !visit.assignedAt) {
        throw new ConflictException('TECHNICIAN_VISIT_NOT_CONFIRMED');
      }
      const [evidence] = await manager.query<Evidence[]>(`
        INSERT INTO technician_visit_evidence (reservation_id, order_id, technician_id, actor_user_id, outcome)
        VALUES ($1,$2,$3,$4,$5) RETURNING ${evidenceFields}
      `, [visit.id, order.id, technician.id, userId, outcome]);
      const failed = outcome === 'UNABLE_TO_COMPLETE';
      const feeDecision = failed
        ? await recordFailedFeeDecision(manager, order, visit.id, visit.fee, await this.originalPayment(manager, order.id), userId)
        : null;
      await manager.query(`
        UPDATE technician_reservations SET status = $2, updated_at = clock_timestamp() WHERE id = $1
      `, [visit.id, failed ? 'CANCELLED' : 'COMPLETED']);
      if (this.activity) {
        await this.activity.record(manager, {
          actorId: userId, action: 'TECHNICIAN_COMPLETED', entityType: 'order', entityId: order.id,
        });
      }
      if (this.notifications) {
        notices.push(await this.notifications.save(manager, {
          userId: order.userId, title: 'Technician visit completed',
          body: 'The technician visit for your order was completed.',
          notificationType: 'TECHNICIAN_COMPLETED', referenceType: 'order', referenceId: order.id,
        }));
      }
      return { ...evidence, feeDecision };
    }).then(async (result) => {
      await this.notifications?.deliver(notices);
      return result;
    });
  }

  confirmCashRefund(orderId: string, adminId: string, cashDisbursed: true) {
    if (cashDisbursed !== true) throw new ConflictException('CASH_DISBURSEMENT_CONFIRMATION_REQUIRED');
    return this.inVisitTransaction(orderId, async (manager, order, visit) => {
      const evidence = await this.evidence(manager, visit.id);
      if (evidence?.outcome !== 'UNABLE_TO_COMPLETE') throw new ConflictException('FAILED_TECHNICIAN_VISIT_REQUIRED');
      if ((await readFailedFeeDecision(manager, visit.id))?.disposition === 'NO_REFUND_DUE') {
        throw new ConflictException('NO_REFUND_DUE');
      }
      const payment = await this.originalPayment(manager, order.id);
      if (!payment || payment.status !== 'PAID') throw new ConflictException('ORIGINAL_PAID_PAYMENT_REQUIRED');
      const [{ collected }] = await manager.query<Array<{ collected: boolean }>>(`
        SELECT EXISTS (SELECT 1 FROM cash_remittances WHERE payment_id = $1 AND amount = $2) AS collected
      `, [payment.id, payment.amount]);
      if (payment.paymentMethod !== 'CASH') throw new ConflictException('CASH_REFUND_NOT_APPLICABLE');
      if (!collected) throw new ConflictException('ORIGINAL_CASH_COLLECTION_REQUIRED');
      return refundFailedTechnicianVisit(manager, order, payment, adminId);
    });
  }

  private async inVisitTransaction<T>(orderId: string, apply: (
    manager: EntityManager, order: OrderEntity, visit: TechnicianReservationEntity,
  ) => Promise<T>) {
    return this.dataSource.transaction(async (manager) => {
      // Delivery transitions and payment confirmation lock the same order first.
      const order = await manager.getRepository(OrderEntity).findOne({
        where: { id: orderId }, lock: { mode: 'pessimistic_write' },
      });
      const visit = order?.technicianRequested && await manager.getRepository(TechnicianReservationEntity).findOne({
        where: { orderId: order.id }, lock: { mode: 'pessimistic_write' },
      });
      if (!order || !visit) throw new NotFoundException('TECHNICIAN_VISIT_NOT_FOUND');
      return apply(manager, order, visit);
    });
  }

  private async evidence(manager: EntityManager, reservationId: string) {
    const [evidence] = await manager.query<Evidence[]>(`
      SELECT ${evidenceFields} FROM technician_visit_evidence WHERE reservation_id = $1
    `, [reservationId]);
    return evidence ?? null;
  }

  private originalPayment(manager: EntityManager, orderId: string) {
    return manager.getRepository(PaymentEntity).findOne({ where: { orderId }, lock: { mode: 'pessimistic_write' } });
  }
}
