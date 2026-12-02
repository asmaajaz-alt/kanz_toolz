import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  LedgerEntryEntity,
  PayoutConfirmationEntity,
  PayoutEntity,
  PayoutItemEntity,
} from './entities/finance.entities';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    TypeOrmModule.forFeature([
      PayoutEntity,
      PayoutItemEntity,
      PayoutConfirmationEntity,
      LedgerEntryEntity,
    ]),
  ],
  controllers: [FinanceController],
  providers: [FinanceService],
})
export class FinanceModule {}
