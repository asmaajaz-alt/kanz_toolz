import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ProductEntity,
  ProductMediaEntity,
  ProductVariantEntity,
  VariantMediaEntity,
} from './entities/products.entities';
import { CategoryEntity } from '../categories/entities/categories.entities';
import {
  ProductsController,
  AdminProductsController,
  AdminVariantsController,
} from './controllers/products.controller';
import { ProductsService } from './services/products.service';

@Module({
  imports: [TypeOrmModule.forFeature([
      ProductEntity,
      ProductVariantEntity,
      ProductMediaEntity,
      VariantMediaEntity,
      CategoryEntity,
    ])],
  controllers: [
    ProductsController,
    AdminProductsController,
    AdminVariantsController,
  ],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
