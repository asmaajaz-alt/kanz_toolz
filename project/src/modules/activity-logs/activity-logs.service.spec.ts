import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/auth.decorators';
import { ActivityLogsController } from './controllers/activity-logs.controller';
import { ActivityLogsService } from './services/activity-logs.service';
import { ActivityLogEntity } from './entities/activity-log.entity';

describe('ActivityLogsService', () => {
  const older = { id: '11111111-1111-4111-8111-111111111111', actorId: 'admin-1', action: 'ORDER_CREATED', entityType: 'order', entityId: '22222222-2222-4222-8222-222222222222', createdAt: new Date('2026-01-01T00:00:00.000Z') };
  const newer = { id: '33333333-3333-4333-8333-333333333333', actorId: 'admin-1', action: 'ORDER_CLOSED', entityType: 'order', entityId: '44444444-4444-4444-8444-444444444444', createdAt: new Date('2026-01-02T00:00:00.000Z') };

  function create(rows: ActivityLogEntity[]) {
    const inserted: unknown[] = [];
    const builder = {
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue(rows),
    };
    const logs = { createQueryBuilder: jest.fn(() => builder) };
    const manager = { getRepository: jest.fn(() => ({ insert: jest.fn(async (row: unknown) => { inserted.push(row); }) })) };
    const service = new ActivityLogsService(logs as never);
    return { service, builder, manager, inserted };
  }

  it('records the actor and entity after the caller supplies the transaction manager', async () => {
    const { service, manager, inserted } = create([]);
    await service.record(manager as never, {
      actorId: 'user-1', action: 'ORDER_CREATED', entityType: 'order', entityId: older.entityId,
    });
    expect(manager.getRepository).toHaveBeenCalledWith(ActivityLogEntity);
    expect(inserted[0]).toMatchObject({ actorId: 'user-1', action: 'ORDER_CREATED', entityType: 'order', entityId: older.entityId });
  });

  it('returns newest activity first and a cursor when another page exists', async () => {
    const { service, builder } = create([newer, older] as ActivityLogEntity[]);
    const page = await service.recent({ pageSize: 1 });
    expect(builder.orderBy).toHaveBeenCalledWith('log.createdAt', 'DESC');
    expect(page.items.map((item) => item.id)).toEqual([newer.id]);
    expect(page.nextCursor).toEqual(expect.any(String));
  });

  it('keeps recent activity admin-only', () => {
    expect(new Reflector().get<string[]>(ROLES_KEY, ActivityLogsController)).toEqual(['ADMIN', 'SUPER_ADMIN']);
  });
});
