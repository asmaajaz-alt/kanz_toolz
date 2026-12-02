import { randomUUID } from 'crypto';
import { EntityManager } from 'typeorm';
import { LedgerEntryEntity } from '../finance/entities/finance.entities';
import { PaymentEntity } from './entities/payments.entities';

// The caller owns the payment lock or has inserted the payment in this transaction.
export async function collectOnlineMockPayment(manager: EntityManager, payment: PaymentEntity, now: Date): Promise<void> {
  payment.status = 'PAID';
  payment.paidAt = now;
  payment.transactionReference = `MOCK-${randomUUID()}`;
  payment.updatedAt = now;
  await manager.getRepository(PaymentEntity).save(payment);
  await manager.getRepository(LedgerEntryEntity).insert({
    orderId: payment.orderId,
    paymentId: payment.id,
    entryType: 'CHECKOUT_PAYMENT_COLLECTED',
    amount: payment.amount,
    currency: payment.currency,
    description: 'Online mock checkout payment',
    createdBy: payment.userId,
    createdAt: now,
  });
}
