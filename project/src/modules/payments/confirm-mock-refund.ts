import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PaymentEntity } from './entities/payments.entities';

export function confirmMockRefund(payment: PaymentEntity, amount: string, key: string): string {
  if (payment.paymentMethod !== 'ONLINE_MOCK' || payment.currency !== 'SYP' || !payment.transactionReference?.trim()
    || !key.trim() || !/^\d{1,10}\.\d{2}$/.test(amount) || Number(amount) > Number(payment.amount)) {
    throw new ConflictException('MOCK_REFUND_CONFIRMATION_FAILED');
  }
  return 'MOCK-REFUND-' + randomUUID();
}
