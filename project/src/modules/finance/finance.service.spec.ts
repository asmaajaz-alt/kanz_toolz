import { ConflictException } from '@nestjs/common';
import { createHash } from 'crypto';
import { IdempotencyKeyEntity } from '../payments/entities/payments.entities';
import {
  LedgerEntryEntity,
  PayoutConfirmationEntity,
  PayoutEntity,
} from './entities/finance.entities';
import { FinanceService } from './services/finance.service';
import { splitRentalCommission } from '../cart/cart.pricing';

describe('FinanceService', () => {
  it.each([
    ['0.00', '0.00', '0.00'],
    ['0.03', '0.00', '0.03'],
    ['0.10', '0.02', '0.08'],
    ['100.00', '15.00', '85.00'],
    ['9999999999.99', '1500000000.00', '8499999999.99'],
  ])('splits the frozen rental amount %s at cent precision', (amount, platformCommission, ownerAmount) => {
    expect(splitRentalCommission(amount)).toEqual({ platformCommission, ownerAmount });
  });
  function createService(options?: {
    payoutMethod?: 'CASH' | 'BANK_TRANSFER' | 'ONLINE_MOCK';
    payoutStatus?: 'PENDING' | 'APPROVED' | 'PROCESSING' | 'PAID' | 'FAILED';
    priorRequest?: Record<string, unknown> | null;
    amount?: string;
    activity?: { record: jest.Mock };
    notifications?: { save: jest.Mock; deliver: jest.Mock };
  }) {
    const payout = {
      id: 'payout-1',
      ownerUserId: 'owner-1',
      orderId: 'order-1',
      amount: options?.amount ?? '125.00',
      currency: 'SYP',
      payoutMethod: options?.payoutMethod ?? 'ONLINE_MOCK',
      status: options?.payoutStatus ?? 'APPROVED',
      paymentReference: null,
      approvedBy: 'admin-1',
      approvedAt: new Date(),
      paidAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const payouts = {
      findOne: jest.fn().mockResolvedValue(payout),
      save: jest.fn(async (value: typeof payout) => value),
    };
    const confirmations = { save: jest.fn(async (value: unknown) => value) };
    const ledger = { save: jest.fn(async (value: unknown) => value) };
    const idempotencyKeys = {
      findOne: jest.fn().mockResolvedValue(options?.priorRequest ?? null),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === PayoutEntity) return payouts;
        if (entity === PayoutConfirmationEntity) return confirmations;
        if (entity === LedgerEntryEntity) return ledger;
        if (entity === IdempotencyKeyEntity) return idempotencyKeys;
        throw new Error('Unexpected repository');
      }),
      query: jest.fn().mockResolvedValue([{ id: 'idempotency-1' }]),
    };
    const dataSource = {
      transaction: jest.fn((work: (transactionManager: unknown) => unknown) =>
        work(manager),
      ),
    };
    return {
      service: new FinanceService(dataSource as never, options?.activity as never, options?.notifications as never),
      payouts,
      confirmations,
      ledger,
      idempotencyKeys,
      manager,
      payout,
    };
  }

  it('simulates and records an online-mock payout idempotently', async () => {
    const { service, payouts, confirmations, ledger, manager } = createService();
    const input = { method: 'ONLINE_MOCK' as const };

    const result = await service.confirmPayout(
      'admin-1',
      'payout-1',
      input,
      'payout-confirmation-key',
    );

    expect(result).toMatchObject({
      payoutId: 'payout-1',
      status: 'PAID',
      method: 'ONLINE_MOCK',
      amount: '125.00',
    });
    expect(result.paymentReference).toMatch(/^MOCK-PAYOUT-/);
    expect(payouts.save).toHaveBeenCalledTimes(2);
    expect(confirmations.save).toHaveBeenCalledWith(expect.objectContaining({
      method: 'ONLINE_MOCK',
      employeeId: null,
      orderTaskId: null,
      ownerPaymentReceivedAt: null,
      paymentReference: result.paymentReference,
    }));
    expect(ledger.save).toHaveBeenCalledWith(expect.objectContaining({
      entryType: 'OWNER_PAYOUT_PAID',
      amount: '125.00',
    }));
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('ON CONFLICT (actor_user_id, idempotency_key) DO NOTHING'),
      expect.arrayContaining(['admin-1', 'payout-confirmation-key']),
    );
  });

  it('returns the saved result when the same payout confirmation key is replayed', async () => {
    const requestHash = createHash('sha256')
      .update('PAYOUT_CONFIRM:payout-1:ONLINE_MOCK')
      .digest('hex');
    const expected = {
      payoutId: 'payout-1',
      status: 'PAID',
      method: 'ONLINE_MOCK',
    };
    const { service, payouts, confirmations, ledger } = createService({
      priorRequest: {
        requestHash,
        responseBody: expected,
      },
    });

    await expect(service.confirmPayout(
      'admin-1',
      'payout-1',
      { method: 'ONLINE_MOCK' },
      'payout-confirmation-key',
    )).resolves.toEqual(expected);

    expect(payouts.save).not.toHaveBeenCalled();
    expect(confirmations.save).not.toHaveBeenCalled();
    expect(ledger.save).not.toHaveBeenCalled();
  });

  it('does not approve a legacy bank-transfer payout', async () => {
    const { service, payouts } = createService({
      payoutMethod: 'BANK_TRANSFER',
      payoutStatus: 'PENDING',
    });

    await expect(service.approvePayout('admin-1', 'payout-1'))
      .rejects.toBeInstanceOf(ConflictException);
    expect(payouts.save).not.toHaveBeenCalled();
  });

  it('does not record a disbursement for a zero-value supplier entitlement', async () => {
    const { service, confirmations, ledger } = createService({ amount: '0.00' });
    await expect(service.confirmPayout('admin-1', 'payout-1', { method: 'ONLINE_MOCK' }, 'zero-payout'))
      .rejects.toMatchObject({ response: { code: 'PAYOUT_AMOUNT_NOT_POSITIVE' } });
    expect(confirmations.save).not.toHaveBeenCalled();
    expect(ledger.save).not.toHaveBeenCalled();
  });

  it('records payout approval only after the status change succeeds', async () => {
    const activity = { record: jest.fn() };
    const notifications = {
      save: jest.fn(async () => ({ userId: 'owner-1', title: 'Payout approved', body: 'A payout for your unit was approved.', notificationType: 'PAYOUT_APPROVED', referenceId: 'payout-1' })),
      deliver: jest.fn(),
    };
    const { service } = createService({ payoutStatus: 'PENDING', activity, notifications });
    await service.approvePayout('admin-1', 'payout-1');
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actorId: 'admin-1', action: 'PAYOUT_APPROVED', entityType: 'payout', entityId: 'payout-1',
    }));
    expect(notifications.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'owner-1' }));
    expect(notifications.deliver).toHaveBeenCalledTimes(1);
  });

  it('does not record payout approval when the payout is not pending', async () => {
    const activity = { record: jest.fn() };
    const notifications = { save: jest.fn(), deliver: jest.fn() };
    const { service } = createService({ payoutStatus: 'PAID', activity, notifications });
    await expect(service.approvePayout('admin-1', 'payout-1')).rejects.toBeInstanceOf(ConflictException);
    expect(activity.record).not.toHaveBeenCalled();
    expect(notifications.save).not.toHaveBeenCalled();
    expect(notifications.deliver).not.toHaveBeenCalled();
  });
});
