import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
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
})
export class DeliveryModule {}
