import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { PackageEntity, PackageItemEntity } from './entities/packages.entities';
import {
  AdminPackagesController,
  CustomPackagesController,
  PackagesController,
} from './packages.controller';
import { PackagesService } from './packages.service';

@Module({
  imports: [TypeOrmModule.forFeature([
    PackageEntity,
    PackageItemEntity,
    ProductVariantEntity,
    ProductEntity,
    CategoryEntity,
  ])],
  controllers: [PackagesController, AdminPackagesController, CustomPackagesController],
  providers: [PackagesService],
})
export class PackagesModule {}
