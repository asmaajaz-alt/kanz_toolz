import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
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

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CheckoutQuoteEntity,
      QuoteItemEntity,
      OrderEntity,
      OrderStatusHistoryEntity,
      OrderLineEntity,
      OrderItemEntity,
    ]),
  ],
  controllers: [OwnerDashboardController, CustomerOrdersController, OrderLifecycleController],
  providers: [OwnerDashboardService, CustomerOrdersService, OrderLifecycleService],
  exports: [OwnerDashboardService],
})
export class OrdersModule {}
