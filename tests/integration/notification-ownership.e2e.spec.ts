import { INestApplication, VersioningType } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { AllExceptionsFilter } from '../../project/src/common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from '../../project/src/common/interceptors/response-envelope.interceptor';
import { RolesGuard } from '../../project/src/modules/auth/auth.guards';
import { DeviceTokenEntity } from '../../project/src/modules/notifications/entities/device-token.entity';
import { NotificationEntity } from '../../project/src/modules/notifications/entities/notification.entity';
import { FcmPushSender } from '../../project/src/modules/notifications/services/fcm-push.sender';
import { NotificationsController } from '../../project/src/modules/notifications/controllers/notifications.controller';
import { NotificationsService } from '../../project/src/modules/notifications/services/notifications.service';

describe('Notification read ownership over HTTP', () => {
  const notificationId = '11111111-1111-4111-8111-111111111111';
  const ownerId = 'owner';
  const route = `/api/v1/notifications/${notificationId}/read`;
  const findOneBy = jest.fn(({ id, userId }: { id: string; userId: string }) =>
    id === notificationId && userId === ownerId ? { id, userId, isRead: false } : null,
  );
  const save = jest.fn();
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [
        NotificationsService,
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: getRepositoryToken(NotificationEntity), useValue: { findOneBy, save } },
        { provide: getRepositoryToken(DeviceTokenEntity), useValue: {} },
        { provide: FcmPushSender, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: { headers: Record<string, unknown>; user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { sub: req.headers['x-test-user'], roles: ['CLIENT'], permissions: [] };
      next();
    });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns 404 and leaves the notification untouched for a different client', async () => {
    const response = await request(app.getHttpServer())
      .patch(route).set('x-test-user', 'another-client').expect(404);
    expect(response.body.error.message).toBe('NOTIFICATION_NOT_FOUND');
    expect(findOneBy).toHaveBeenCalledWith({ id: notificationId, userId: 'another-client' });
    expect(save).not.toHaveBeenCalled();
  });

  it('marks an owned notification as read and returns it in the response envelope', async () => {
    const response = await request(app.getHttpServer())
      .patch(route).set('x-test-user', ownerId).expect(200);
    expect(response.body.data).toMatchObject({ id: notificationId, userId: ownerId, isRead: true });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ isRead: true, readAt: expect.any(Date) }));
  });
});
