import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateKeyPairSync } from 'node:crypto';
import { FcmPushSender } from './fcm-push.sender';
import { NotificationsService } from './notifications.service';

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
    get: jest.fn((key: string) => ({
      FIREBASE_PROJECT_ID: 'project',
      FIREBASE_CLIENT_EMAIL: 'push@example.com',
      FIREBASE_PRIVATE_KEY: pem,
    }[key])),
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stays disabled without credentials', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    const sender = new FcmPushSender({ get: jest.fn(() => undefined) } as unknown as ConfigService);
    await expect(sender.send('token', 'Title', 'Body', { notificationType: 'ORDER_CREATED', referenceId: '1' }))
      .resolves.toBe('disabled');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats an unregistered token as invalid and another FCM error as a non-throwing failure', async () => {
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { status: 'INTERNAL' } }), { status: 500 }));
    const sender = new FcmPushSender(configured as unknown as ConfigService);
    await expect(sender.send('token', 'Title', 'Body', {})).resolves.toBe('invalid');
    await expect(sender.send('token', 'Title', 'Body', {})).resolves.toBe('failed');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
