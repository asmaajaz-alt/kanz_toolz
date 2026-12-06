import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeviceTokenEntity } from './entities/device-token.entity';
import { NotificationEntity } from './entities/notification.entity';
import { FcmPushSender } from './services/fcm-push.sender';
import { NotificationsController } from './controllers/notifications.controller';
import { NotificationsService } from './services/notifications.service';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationEntity, DeviceTokenEntity])],
  controllers: [NotificationsController],
  providers: [NotificationsService, FcmPushSender],
  exports: [NotificationsService],
})
export class NotificationsModule {}
