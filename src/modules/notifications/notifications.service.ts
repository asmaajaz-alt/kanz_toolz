import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { CursorQueryDto, cursorPage, cursorPredicate, parseCursor } from '../../common/pagination/cursor-pagination';
import { DeviceTokenEntity } from './entities/device-token.entity';
import { NotificationEntity } from './entities/notification.entity';
import { FcmPushSender } from './fcm-push.sender';

export interface NotificationInput {
  userId: string;
  title: string;
  body: string;
  notificationType: string;
  referenceType: string;
  referenceId: string;
}

export interface SavedNotification {
  userId: string;
  title: string;
  body: string;
  notificationType: string;
  referenceId: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(NotificationEntity) private readonly notifications: Repository<NotificationEntity>,
    @InjectRepository(DeviceTokenEntity) private readonly tokens: Repository<DeviceTokenEntity>,
    private readonly push: FcmPushSender,
  ) {}

  async save(manager: EntityManager, input: NotificationInput): Promise<SavedNotification> {
    const now = new Date();
    await manager.getRepository(NotificationEntity).insert({
      ...input,
      isRead: false,
      readAt: null,
      createdAt: now,
    });
    return {
      userId: input.userId,
      title: input.title,
      body: input.body,
      notificationType: input.notificationType,
      referenceId: input.referenceId,
    };
  }

  async deliver(items: SavedNotification[]): Promise<void> {
    for (const item of items) {
      try {
        const tokens = await this.tokens.find({ where: { userId: item.userId } });
        for (const token of tokens) {
          const result = await this.push.send(token.token, item.title, item.body, {
            notificationType: item.notificationType,
            referenceId: item.referenceId,
          });
          if (result === 'invalid') await this.tokens.delete({ id: token.id });
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'unknown';
        this.logger.warn(`Notification push skipped: ${reason}`);
      }
    }
  }

  async list(userId: string, query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.notifications.createQueryBuilder('notification')
      .where('notification.user_id = :userId', { userId })
      .orderBy('notification.createdAt', 'DESC')
      .addOrderBy('notification.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      const anchor = await this.notifications.findOneBy({ id: cursor.id, userId });
      if (!anchor || anchor.createdAt.getTime() !== cursor.createdAt.getTime()) {
        builder.andWhere('1 = 0');
      } else {
        builder.andWhere(cursorPredicate('notification'), {
          cursorCreatedAt: cursor.createdAt,
          cursorId: cursor.id,
        });
      }
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    const unreadCount = await this.notifications.count({ where: { userId, isRead: false } });
    return { items: page.items, nextCursor: page.nextCursor, unreadCount };
  }

  async markRead(userId: string, notificationId: string) {
    const notification = await this.notifications.findOneBy({ id: notificationId, userId });
    if (!notification) throw new NotFoundException('NOTIFICATION_NOT_FOUND');
    if (!notification.isRead) {
      notification.isRead = true;
      notification.readAt = new Date();
      await this.notifications.save(notification);
    }
    return notification;
  }

  async markAllRead(userId: string) {
    const now = new Date();
    await this.notifications.update({ userId, isRead: false }, { isRead: true, readAt: now });
    return { updated: true };
  }

  async registerToken(userId: string, token: string) {
    const existing = await this.tokens.findOneBy({ token });
    if (existing) {
      if (existing.userId !== userId) {
        existing.userId = userId;
        await this.tokens.save(existing);
      }
      return { id: existing.id, registered: true };
    }
    const saved = await this.tokens.save(this.tokens.create({ userId, token, createdAt: new Date() }));
    return { id: saved.id, registered: true };
  }

  async removeToken(userId: string, token: string) {
    const existing = await this.tokens.findOneBy({ token, userId });
    if (!existing) throw new NotFoundException('DEVICE_TOKEN_NOT_FOUND');
    await this.tokens.delete({ id: existing.id });
    return { removed: true };
  }
}
