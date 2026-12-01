
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AvailabilityModule } from '../availability/availability.module';
import { DeliveryModule } from '../delivery/delivery.module';
import {
  CheckoutQuoteEntity,
  OrderEntity,
  OrderItemEntity,
  OrderLineEntity,
  OrderStatusHistoryEntity,
  QuoteItemEntity,
} from './entities/orders.entities';
import { CustomerOrdersController } from './customer-orders.controller';
import { CustomerOrdersService } from './customer-orders.service';
import { OrderLifecycleController } from './order-lifecycle.controller';
import { OrderLifecycleService } from './order-lifecycle.service';
import { OwnerDashboardController } from './owner-dashboard.controller';
import { OwnerDashboardService } from './owner-dashboard.service';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

@Module({
  imports: [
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
    OrderLifecycleController,
  ],
  providers: [
    OwnerDashboardService,
    CustomerOrdersService,
    QuotesService,
    OrderLifecycleService,
  ],
  exports: [OwnerDashboardService],
})
export class OrdersModule {}
