import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  LedgerEntryEntity,
  PayoutConfirmationEntity,
  PayoutEntity,
  PayoutItemEntity,
} from './entities/finance.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PayoutEntity,
      PayoutItemEntity,
      PayoutConfirmationEntity,
      LedgerEntryEntity,
    ]),
  ],
})
export class FinanceModule {}
