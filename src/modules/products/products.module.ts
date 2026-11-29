import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ProductEntity,
  ProductMediaEntity,
  ProductVariantEntity,
  VariantMediaEntity,
} from './entities/products.entities';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { ProductRequestEntity } from './entities/product-request.entity';
import { ProductsController, AdminProductRequestsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [TypeOrmModule.forFeature([
      ProductEntity,
      ProductVariantEntity,
      ProductMediaEntity,
      VariantMediaEntity,
      ProductRequestEntity,
      CategoryEntity,
    ])],
  controllers: [ProductsController, AdminProductRequestsController],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
