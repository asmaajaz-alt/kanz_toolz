import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminTechnicianVisitsController, TechnicianVisitsController } from './controllers/technician-visits.controller';
import { TechnicianVisitsService } from './services/technician-visits.service';
import {
  TechnicianEntity,
  TechnicianFeeSettingEntity,
  TechnicianReservationEntity,
} from './entities/technicians.entities';

@Module({
  controllers: [AdminTechnicianVisitsController, TechnicianVisitsController],
  providers: [TechnicianVisitsService],
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    TypeOrmModule.forFeature([
      TechnicianEntity,
      TechnicianFeeSettingEntity,
      TechnicianReservationEntity,
    ]),
  ],
})
export class TechniciansModule {}
