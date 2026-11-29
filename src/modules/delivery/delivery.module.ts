import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryZonesController } from './delivery-zones.controller';
import { DeliveryZonesService } from './delivery-zones.service';
import {
  CompanyLocationEntity,
  DeliveryZoneAreaEntity,
  DeliveryZoneEntity,
  OrderTaskEntity,
} from './entities/delivery.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DeliveryZoneEntity,
      DeliveryZoneAreaEntity,
      CompanyLocationEntity,
      OrderTaskEntity,
    ]),
  ],
  controllers: [DeliveryZonesController],
  providers: [DeliveryZonesService],
  exports: [DeliveryZonesService],
})
export class DeliveryModule {}
