import { Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateKeyPairSync } from 'node:crypto';
import { CheckoutService } from '../orders/checkout/services/checkout.service';
import { CheckoutQuoteEntity, QuoteItemEntity } from '../orders/entities/orders.entities';
import { IdempotencyKeyEntity, PaymentEntity } from '../payments/entities/payments.entities';
import { NotificationEntity } from './entities/notification.entity';
import { FcmPushSender } from './services/fcm-push.sender';
import { NotificationsService } from './services/notifications.service';

describe('NotificationsService', () => {
  const mine = {
    id: '11111111-1111-4111-8111-111111111111',
    userId: 'user-1',
    title: 'Order confirmed',
    body: 'Your rental order was created.',
    isRead: false,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  };

  function create(pushResult: 'sent' | 'invalid' | 'failed' | 'disabled' = 'sent') {
    const builder = {
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([mine]),
    };
    const notifications = {
      createQueryBuilder: jest.fn(() => builder),
      count: jest.fn().mockResolvedValue(1),
      findOneBy: jest.fn(async (where: { id?: string; userId?: string }) => where.userId === 'user-1' ? mine : null),
      save: jest.fn(async (value: unknown) => value),
      update: jest.fn(),
    };
    const tokens = {
      find: jest.fn().mockResolvedValue([{ id: 'token-row', userId: 'user-1', token: 'fcm-token-value-0000000001' }]),
      findOneBy: jest.fn(async (where: { token: string; userId?: string }) => {
        if (where.userId && where.userId !== 'user-1') return null;
        return { id: 'token-row', userId: 'user-1', token: where.token };
      }),
      save: jest.fn(async (value: { id?: string; userId: string; token: string }) => ({ id: value.id ?? 'token-row', ...value })),
      create: jest.fn((value: unknown) => value),
      delete: jest.fn(),
    };
    const push = { send: jest.fn().mockResolvedValue(pushResult) };
    const service = new NotificationsService(notifications as never, tokens as never, push as never);
    return { service, notifications, tokens, push, builder };
  }

  it('lists only the authenticated user and reports the unread count', async () => {
    const { service, builder, notifications } = create();
    const page = await service.list('user-1', { pageSize: 25 });
    expect(builder.where).toHaveBeenCalledWith('notification.user_id = :userId', { userId: 'user-1' });
    expect(page.items).toEqual([mine]);
    expect(page.unreadCount).toBe(1);
    expect(notifications.count).toHaveBeenCalledWith({ where: { userId: 'user-1', isRead: false } });
  });

  it('does not use another user cursor as a page anchor', async () => {
    const { service, builder, notifications } = create();
    notifications.findOneBy.mockResolvedValueOnce(null);
    const cursor = Buffer.from(JSON.stringify({
      createdAt: mine.createdAt.toISOString(),
      id: mine.id,
    })).toString('base64url');
    await service.list('user-2', { pageSize: 25, cursor });
    expect(builder.andWhere).toHaveBeenCalledWith('1 = 0');
  });

  it('marks one owned notification and all owned notifications as read', async () => {
    const { service, notifications } = create();
    await service.markRead('user-1', mine.id);
    expect(notifications.save).toHaveBeenCalledWith(expect.objectContaining({ isRead: true }));
    await service.markAllRead('user-1');
    expect(notifications.update).toHaveBeenCalledWith(
      { userId: 'user-1', isRead: false },
      expect.objectContaining({ isRead: true }),
    );
    await expect(service.markRead('user-2', mine.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('registers a token for the current user and removes only that user token', async () => {
    const { service, tokens } = create();
    tokens.findOneBy.mockResolvedValueOnce(null);
    await service.registerToken('user-1', 'fcm-token-value-0000000001');
    expect(tokens.save).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1' }));
    tokens.findOneBy.mockResolvedValueOnce({ id: 'token-row', userId: 'other', token: 'fcm-token-value-0000000001' });
    await service.registerToken('user-1', 'fcm-token-value-0000000001');
    expect(tokens.save).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'user-1' }));
    await service.removeToken('user-1', 'fcm-token-value-0000000001');
    expect(tokens.delete).toHaveBeenCalledWith({ id: 'token-row' });
    tokens.findOneBy.mockResolvedValueOnce(null);
    await expect(service.removeToken('user-2', 'fcm-token-value-0000000001')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes an invalid token and keeps a failed push from throwing', async () => {
    const invalid = create('invalid');
    await invalid.service.deliver([{
      userId: 'user-1', title: 'Order confirmed', body: 'Saved first.', notificationType: 'ORDER_CREATED', referenceId: mine.id,
    }]);
    expect(invalid.tokens.delete).toHaveBeenCalledWith({ id: 'token-row' });

    const failed = create('failed');
    await expect(failed.service.deliver([{
      userId: 'user-1', title: 'Order confirmed', body: 'Saved first.', notificationType: 'ORDER_CREATED', referenceId: mine.id,
    }])).resolves.toBeUndefined();
    expect(failed.tokens.delete).not.toHaveBeenCalled();

    const thrown = create('failed');
    thrown.push.send.mockRejectedValue(new Error('network down'));
    await expect(thrown.service.deliver([{
      userId: 'user-1', title: 'Order confirmed', body: 'Saved first.', notificationType: 'ORDER_CREATED', referenceId: mine.id,
    }])).resolves.toBeUndefined();
  });
});

describe('FcmPushSender', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n');
  const configured = {
    getOrThrow: jest.fn((key: string) => key === 'FIREBASE_OAUTH_TIMEOUT_MS' ? 100 : 200),
    get: jest.fn((key: string) => ({
      FIREBASE_PROJECT_ID: 'project',
      FIREBASE_CLIENT_EMAIL: 'push@example.com',
      FIREBASE_PRIVATE_KEY: pem,
    }[key])),
  };

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(['OAuth', 'FCM'])('bounds a stalled %s request and logs only safe metadata', async (operation) => {
    jest.useFakeTimers();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation((_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('private network detail')), { once: true });
      });
    });
    if (operation === 'FCM') {
      fetchMock.mockResolvedValueOnce(Response.json({ access_token: 'private-access-token' }));
    }
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    const result = sender.send('private-device-token', 'Title', 'Body', {});
    await jest.advanceTimersByTimeAsync(operation === 'OAuth' ? 100 : 200);
    await expect(result).resolves.toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(new RegExp(operation + '.*timeout'));
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private-|push@example.com/);
    expect(fetchMock).toHaveBeenCalledTimes(operation === 'OAuth' ? 1 : 2);
  });

  it('stays disabled without credentials', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    const sender = new FcmPushSender({ get: jest.fn(() => undefined) } as unknown as ConfigService);
    await expect(sender.send('token', 'Title', 'Body', { notificationType: 'ORDER_CREATED', referenceId: '1' }))
      .resolves.toBe('disabled');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('authenticates and sends a push before the deadlines', async () => {
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json({ access_token: 'fixture-access-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    await expect(sender.send('device', 'Title', 'Body', {})).resolves.toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the committed checkout and notification when FCM times out, including on replay', async () => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    let committed = false;
    let savedResponse: { requestHash: string; responseBody: unknown } | undefined;
    const insertNotification = jest.fn();
    const savePayment = jest.fn(async (value: object) => ({ ...value, id: 'payment' }));
    const quote = { id: 'quote', status: 'PENDING', expiresAt: new Date(), deliveryZoneId: 'zone', totalAmount: '100.00', currency: 'SYP' };
    const item = {
      unitId: 'unit', ownerUserId: null, variantId: 'variant', cartLineId: 'cart-line',
      deliveryAddressSnapshot: { id: 'address', city: 'city', area: 'area' },
      rentalStart: new Date(2030, 0, 1), rentalEnd: new Date(2030, 0, 2), packageTypeSnapshot: 'CUSTOM',
    };
    const consumed = { set: () => consumed, where: () => consumed, execute: async () => ({ affected: 1 }) };
    const repository = {
      create: (value: object) => value, save: async (value: object) => ({ ...value, id: 'saved' }), insert: jest.fn(),
    };
    const manager = {
      getRepository(entity: unknown) {
        if (entity === CheckoutQuoteEntity) return { findOne: async () => quote, createQueryBuilder: () => ({ update: () => consumed }) };
        if (entity === QuoteItemEntity) return { find: async () => [item] };
        if (entity === IdempotencyKeyEntity) return { findOneBy: async () => savedResponse };
        if (entity === PaymentEntity) return { ...repository, save: savePayment };
        if (entity === NotificationEntity) return { insert: insertNotification };
        return repository;
      },
      async query(sql: string, values: string[]) {
        if (sql.includes(' AS live')) return [{ live: true }];
        if (sql.includes('FROM units')) return [{ id: 'unit', variant_id: 'variant', owner_user_id: null }];
        if (sql.includes(' AS now')) return [{ now: new Date() }];
        if (sql.includes('INSERT INTO idempotency_keys')) {
          savedResponse = { requestHash: values[2], responseBody: JSON.parse(values[3]) };
          return [{ id: 'key' }];
        }
        return [];
      },
    };
    const dataSource = {
      async transaction(run: (connection: typeof manager) => Promise<unknown>) {
        const result = await run(manager);
        committed = true;
        return result;
      },
    };
    let committedAtDelivery = false;
    let notificationsAtDelivery = 0;
    let pushSignal: AbortSignal | undefined;
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json({ access_token: 'fixture-access-token' }))
      .mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        committedAtDelivery = committed;
        notificationsAtDelivery = insertNotification.mock.calls.length;
        pushSignal = init?.signal ?? undefined;
        pushSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }));
    const tokens = { find: async () => [{ id: 'device-id', token: 'device-token' }], delete: jest.fn() };
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    const notifications = new NotificationsService({} as never, tokens as never, sender);
    const checkout = new CheckoutService(dataSource as never,
      { evaluate: async () => ({ available: true }) } as never,
      { resolveAddress: async () => ({ id: 'zone' }) } as never, undefined, notifications);
    const first = checkout.confirm('user', 'quote', 'CASH', 'key');
    await jest.advanceTimersByTimeAsync(200);
    const response = await first;
    expect(committedAtDelivery).toBe(true);
    expect(notificationsAtDelivery).toBe(1);
    expect(pushSignal?.aborted).toBe(true);
    expect(response).toMatchObject({ orderId: 'saved', payment: { id: 'payment' } });
    await expect(checkout.confirm('user', 'quote', 'CASH', 'key')).resolves.toEqual(response);
    expect(insertNotification).toHaveBeenCalledTimes(1);
    expect(savePayment).toHaveBeenCalledTimes(1);
    expect(tokens.delete).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('logs an OAuth rejection once without including the provider response', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json({ error: 'private-provider-response' }, { status: 403 }));
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    await expect(sender.send('device', 'Title', 'Body', {})).resolves.toBe('failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/^OAuth failure \(\d+ms\)$/)]]);
  });

  it('treats an unregistered token as invalid and another FCM error as a non-throwing failure', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: 'private-provider-response' } }), { status: 500 }));
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    await expect(sender.send('token', 'Title', 'Body', {})).resolves.toBe('invalid');
    await expect(sender.send('token', 'Title', 'Body', {})).resolves.toBe('failed');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/^FCM failure \(\d+ms\)$/)]]);
  });
});
