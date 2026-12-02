import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OrderEntity } from '../orders/entities/orders.entities';
import { confirmMockRefund } from '../payments/confirm-mock-refund';
import { PaymentEntity } from '../payments/entities/payments.entities';

export interface TechnicianRefund {
  amount: string;
  method: 'CASH' | 'ONLINE_MOCK';
  refundReference: string | null;
  refundedAt: Date;
}

export const failedFeeDispositions = [
  'NO_REFUND_DUE', 'CASH_REFUND_PENDING', 'ONLINE_MOCK_REFUND_PENDING', 'ONLINE_MOCK_REFUNDED',
] as const;
export interface FailedFeeDecision {
  disposition: (typeof failedFeeDispositions)[number];
  amount: string;
  decidedAt: Date;
}

const feeDecisionFields = 'disposition, amount, decided_at AS "decidedAt"';

export async function readFailedFeeDecision(manager: EntityManager, reservationId: string) {
  const [decision] = await manager.query<FailedFeeDecision[]>(`
    SELECT ${feeDecisionFields} FROM technician_failed_fee_decisions WHERE reservation_id = $1
  `, [reservationId]);
  return decision ?? null;
}

// Order, reservation and payment are locked by the completion transaction.
export async function recordFailedFeeDecision(
  manager: EntityManager, order: OrderEntity, reservationId: string, fee: string, payment: PaymentEntity | null, actorId: string,
) {
  if (!payment || payment.userId !== order.userId || payment.amount !== order.totalAmount
    || payment.currency !== 'SYP' || order.currency !== 'SYP' || fee !== order.technicianFee
    || !['PENDING', 'PAID'].includes(payment.status)) {
    throw new ConflictException('ORIGINAL_TECHNICIAN_PAYMENT_REQUIRED');
  }
  let disposition: FailedFeeDecision['disposition'];
  if (payment.paymentMethod === 'ONLINE_MOCK') {
    disposition = 'ONLINE_MOCK_REFUND_PENDING';
    if (payment.status === 'PAID') {
      await refundFailedTechnicianVisit(manager, order, payment);
      disposition = 'ONLINE_MOCK_REFUNDED';
    }
  } else {
    const [{ collected }] = await manager.query<Array<{ collected: boolean }>>(`
      SELECT EXISTS (SELECT 1 FROM cash_remittances WHERE payment_id = $1 AND amount = $2) AS collected
    `, [payment.id, payment.amount]);
    if (collected !== (payment.status === 'PAID') || (collected && !payment.paidAt)) {
      throw new ConflictException('ORIGINAL_CASH_COLLECTION_REQUIRED');
    }
    disposition = collected ? 'CASH_REFUND_PENDING' : 'NO_REFUND_DUE';
  }
  const [decision] = await manager.query<FailedFeeDecision[]>(`
    INSERT INTO technician_failed_fee_decisions (reservation_id, order_id, payment_id, amount, disposition, actor_user_id)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${feeDecisionFields}
  `, [reservationId, order.id, payment.id, fee, disposition, actorId]);
  return decision;
}

export async function readTechnicianRefund(manager: EntityManager, reservationId: string) {
  const [refund] = await manager.query<TechnicianRefund[]>(`
    SELECT amount, method, refund_reference AS "refundReference", refunded_at AS "refundedAt"
    FROM technician_fee_refunds WHERE reservation_id = $1
  `, [reservationId]);
  return refund ?? null;
}

// Call with the order and original payment locked.
export async function refundFailedTechnicianVisit(
  manager: EntityManager, order: OrderEntity, payment: PaymentEntity, cashAdminId?: string,
) {
  const [failed] = await manager.query<Array<{ id: string; fee: string; actorId: string }>>(`
    SELECT r.id, r.fee, e.actor_user_id AS "actorId" FROM technician_reservations r
    JOIN technician_visit_evidence e ON e.reservation_id = r.id
    WHERE r.order_id = $1 AND e.outcome = 'UNABLE_TO_COMPLETE'
  `, [order.id]);
  if (!failed) {
    if (cashAdminId) throw new ConflictException('FAILED_TECHNICIAN_VISIT_REQUIRED');
    return null;
  }
  if (payment.orderId !== order.id || payment.userId !== order.userId || payment.amount !== order.totalAmount
    || payment.currency !== 'SYP' || order.currency !== 'SYP' || failed.fee !== order.technicianFee
    || payment.status !== 'PAID' || !payment.paidAt) {
    throw new ConflictException('ORIGINAL_PAID_PAYMENT_REQUIRED');
  }
  if (cashAdminId && payment.paymentMethod !== 'CASH') throw new ConflictException('CASH_REFUND_NOT_APPLICABLE');
  const existing = await readTechnicianRefund(manager, failed.id);
  if (existing) return existing;
  const refundReference = cashAdminId ? null : confirmMockRefund(payment, failed.fee, failed.id);
  const [refund] = await manager.query<TechnicianRefund[]>(`
    INSERT INTO technician_fee_refunds (reservation_id, order_id, payment_id, amount, method, refund_reference, actor_user_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    RETURNING amount, method, refund_reference AS "refundReference", refunded_at AS "refundedAt"
  `, [failed.id, order.id, payment.id, failed.fee, payment.paymentMethod, refundReference, cashAdminId ?? failed.actorId]);
  return refund;
}
