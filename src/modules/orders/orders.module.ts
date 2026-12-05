
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { AvailabilityModule } from '../availability/availability.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeliveryModule } from '../delivery/delivery.module';
import {
  CheckoutQuoteEntity,
  OrderEntity,
  OrderItemEntity,
  OrderLineEntity,
  OrderStatusHistoryEntity,
  QuoteItemEntity,
} from './entities/orders.entities';
import { CustomerOrdersController } from './customer-orders/customer-orders.controller';
import { CustomerOrdersService } from './customer-orders/customer-orders.service';
import { OwnerDashboardController } from './owner-dashboard/owner-dashboard.controller';
import { OwnerDashboardService } from './owner-dashboard/owner-dashboard.service';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

@Module({
  imports: [
    ActivityLogsModule,
    NotificationsModule,
    AvailabilityModule,
    DeliveryModule,
    TypeOrmModule.forFeature([
      CheckoutQuoteEntity,
      QuoteItemEntity,
      OrderEntity,
      OrderStatusHistoryEntity,
      OrderLineEntity,
      OrderItemEntity,
    ]),
  ],
  controllers: [
    OwnerDashboardController,
    CustomerOrdersController,
    QuotesController,
    CheckoutController,
  ],
  providers: [
    OwnerDashboardService,
    CustomerOrdersService,
    QuotesService,
    CheckoutService,
  ],
  exports: [OwnerDashboardService],
})
export class OrdersModule {}
