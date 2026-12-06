import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { InsuranceSettlementController } from './controllers/insurance-settlement.controller';
import { InsuranceSettlementService } from './services/insurance-settlement.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  InsuranceDecisionEntity,
  InsuranceDecisionMediaEntity,
  InsurancePolicyEntity,
  InsuranceSettlementEntity,
} from './entities/insurance.entities';

@Module({
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    TypeOrmModule.forFeature([
      InsurancePolicyEntity,
      InsuranceDecisionEntity,
      InsuranceDecisionMediaEntity,
      InsuranceSettlementEntity,
    ]),
  ],
  controllers: [InsuranceSettlementController],
  providers: [InsuranceSettlementService],
})
export class InsuranceModule {}
