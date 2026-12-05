import { Module } from '@nestjs/common';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { ConditionReportsModule } from '../condition-reports/condition-reports.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminDeliveryTasksController, EmployeeDeliveryTasksController } from './tasks/controllers/delivery-tasks.controller';
import { DeliveryTasksService } from './tasks/services/delivery-tasks.service';
import { DeliveryWorkflowController } from './outbound/controllers/delivery-workflow.controller';
import { DeliveryWorkflowService } from './outbound/services/delivery-workflow.service';
import { AdminReturnCustodyController, ReturnCustodyController } from './returns/controllers/return-custody.controller';
import { ReturnCustodyService } from './returns/services/return-custody.service';
import { DeliveryZonesController } from './zones/controllers/delivery-zones.controller';
import { DeliveryZonesService } from './zones/services/delivery-zones.service';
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
