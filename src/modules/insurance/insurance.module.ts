import { Module } from '@nestjs/common';
import { InsuranceSettlementController } from './insurance-settlement.controller';
import { InsuranceSettlementService } from './insurance-settlement.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  InsuranceDecisionEntity,
  InsuranceDecisionMediaEntity,
  InsurancePolicyEntity,
  InsuranceSettlementEntity,
} from './entities/insurance.entities';

@Module({
  imports: [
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
