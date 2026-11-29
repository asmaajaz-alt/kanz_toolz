import { Module } from '@nestjs/common';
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
