import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { ConditionReportsModule } from '../condition-reports/condition-reports.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminDeliveryTasksController, EmployeeDeliveryTasksController } from './tasks/delivery-tasks.controller';
import { DeliveryTasksService } from './tasks/delivery-tasks.service';
import { DeliveryWorkflowController } from './outbound/delivery-workflow.controller';
import { DeliveryWorkflowService } from './outbound/delivery-workflow.service';
import { AdminReturnCustodyController, ReturnCustodyController } from './returns/return-custody.controller';
import { ReturnCustodyService } from './returns/return-custody.service';
import { DeliveryZonesController } from './zones/delivery-zones.controller';
import { DeliveryZonesService } from './zones/delivery-zones.service';
import {
  CompanyLocationEntity,
  DeliveryZoneAreaEntity,
  DeliveryZoneEntity,
  OrderTaskEntity,
} from './entities/delivery.entities';

@Module({
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    ConditionReportsModule,
    TypeOrmModule.forFeature([
      DeliveryZoneEntity,
      DeliveryZoneAreaEntity,
      CompanyLocationEntity,
      OrderTaskEntity,
    ]),
  ],
  controllers: [DeliveryZonesController, AdminDeliveryTasksController, EmployeeDeliveryTasksController, DeliveryWorkflowController, ReturnCustodyController, AdminReturnCustodyController],
  providers: [DeliveryZonesService, DeliveryTasksService, DeliveryWorkflowService, ReturnCustodyService],
  exports: [DeliveryZonesService],
})
export class DeliveryModule {}
