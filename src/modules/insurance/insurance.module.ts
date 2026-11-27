import { Module } from '@nestjs/common';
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
})
export class InsuranceModule {}
