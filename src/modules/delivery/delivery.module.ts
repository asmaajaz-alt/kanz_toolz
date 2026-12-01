import { Module } from '@nestjs/common';
import { ConditionReportsModule } from '../condition-reports/condition-reports.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminDeliveryTasksController, EmployeeDeliveryTasksController } from './delivery-tasks.controller';
import { DeliveryTasksService } from './delivery-tasks.service';
import { DeliveryWorkflowController } from './delivery-workflow.controller';
import { DeliveryWorkflowService } from './delivery-workflow.service';
import { AdminReturnCustodyController, ReturnCustodyController } from './return-custody.controller';
import { ReturnCustodyService } from './return-custody.service';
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
