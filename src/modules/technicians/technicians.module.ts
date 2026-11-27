import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  TechnicianEntity,
  TechnicianFeeSettingEntity,
  TechnicianReservationEntity,
} from './entities/technicians.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TechnicianEntity,
      TechnicianFeeSettingEntity,
      TechnicianReservationEntity,
    ]),
  ],
})
export class TechniciansModule {}
