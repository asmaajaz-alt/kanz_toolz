import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LedgerEntryEntity } from '../finance/entities/finance.entities';
import { OrderEntity } from '../orders/entities/orders.entities';
import {
  CashRemittanceEntity,
  IdempotencyKeyEntity,
  PaymentEntity,
} from './entities/payments.entities';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    TypeOrmModule.forFeature([
      PaymentEntity,
      CashRemittanceEntity,
      IdempotencyKeyEntity,
      OrderEntity,
      LedgerEntryEntity,
    ]),
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService],
})
export class PaymentsModule {}
