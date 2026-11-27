import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PriceReviewRequestEntity,
  UnitEntity,
  UnitMediaEntity,
  UnitPriceHistoryEntity,
} from './entities/units.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UnitEntity,
      UnitMediaEntity,
      UnitPriceHistoryEntity,
      PriceReviewRequestEntity,
    ]),
  ],
})
export class UnitsModule {}
