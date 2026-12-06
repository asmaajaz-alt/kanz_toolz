import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { CursorQueryDto, cursorPage, cursorPredicate, parseCursor } from '../../../common/pagination/cursor-pagination';
import { ActivityLogEntity } from '../entities/activity-log.entity';

export interface ActivityInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
}

@Injectable()
export class ActivityLogsService {
  constructor(
    @InjectRepository(ActivityLogEntity) private readonly logs: Repository<ActivityLogEntity>,
  ) {}

  async record(manager: EntityManager, input: ActivityInput): Promise<void> {
    const now = new Date();
    await manager.getRepository(ActivityLogEntity).insert({ ...input, createdAt: now });
  }

  async recent(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.logs.createQueryBuilder('log')
      .orderBy('log.createdAt', 'DESC')
      .addOrderBy('log.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('log'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: page.items.map((log) => ({
        id: log.id,
        actorId: log.actorId,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        createdAt: log.createdAt,
      })),
      nextCursor: page.nextCursor,
    };
  }
}
