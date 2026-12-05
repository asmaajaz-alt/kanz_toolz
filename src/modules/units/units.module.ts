import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  PriceReviewRequestEntity,
  UnitEntity,
  UnitMediaEntity,
  UnitPriceHistoryEntity,
} from './entities/units.entities';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { MediaEntity } from '../media/entities/media.entity';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import {
  PublicationRequestEntity,
  PublicationRequestMediaEntity,
} from './entities/publication-request.entity';
import {
  AdminPublicationRequestsController,
  PublicationRequestsController,
} from './publication-requests/controllers/publication-requests.controller';
import { PublicationRequestsService } from './publication-requests/services/publication-requests.service';
import { UnitsController, AdminUnitsController } from './management/controllers/units.controller';
import { UnitsService } from './management/services/units.service';

@Module({
  imports: [
    ActivityLogsModule,
    TypeOrmModule.forFeature([
      UnitEntity,
      UnitMediaEntity,
      UnitPriceHistoryEntity,
      PriceReviewRequestEntity,
      ProductEntity,
      ProductVariantEntity,
      CategoryEntity,
      MediaEntity,
      PublicationRequestEntity,
      PublicationRequestMediaEntity,
    ]),
  ],
  controllers: [
    UnitsController,
    AdminUnitsController,
    PublicationRequestsController,
    AdminPublicationRequestsController,
  ],
  providers: [UnitsService, PublicationRequestsService],
  exports: [UnitsService],
})
export class UnitsModule {}
