import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PriceReviewRequestEntity,
  UnitEntity,
  UnitMediaEntity,
  UnitPriceHistoryEntity,
} from './entities/units.entities';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { UnitsController, AdminUnitsController } from './units.controller';
import { UnitsService } from './units.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UnitEntity,
      UnitMediaEntity,
      UnitPriceHistoryEntity,
      PriceReviewRequestEntity,
      ProductEntity,
      ProductVariantEntity,
      CategoryEntity,
    ]),
  ],
  controllers: [UnitsController, AdminUnitsController],
  providers: [UnitsService],
  exports: [UnitsService],
})
export class UnitsModule {}
