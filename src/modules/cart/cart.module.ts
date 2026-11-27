import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CartEntity,
  CartLineEntity,
  CartLineItemEntity,
} from './entities/cart.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([CartEntity, CartLineEntity, CartLineItemEntity]),
  ],
})
export class CartModule {}
