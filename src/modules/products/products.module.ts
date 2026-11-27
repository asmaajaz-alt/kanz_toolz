import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ProductEntity,
  ProductMediaEntity,
  ProductVariantEntity,
  VariantMediaEntity,
} from './entities/products.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProductEntity,
      ProductVariantEntity,
      ProductMediaEntity,
      VariantMediaEntity,
    ]),
  ],
})
export class ProductsModule {}
