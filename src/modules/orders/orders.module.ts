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
})
export class OrdersModule {}
