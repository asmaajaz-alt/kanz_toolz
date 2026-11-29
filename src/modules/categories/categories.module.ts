import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CategoryEntity,
  CategoryRequestEntity,
} from './entities/categories.entities';
import { CategoriesController, AdminCategoryRequestsController } from './categories.controller';
import { CategoriesService } from './categories.service';

@Module({
  imports: [TypeOrmModule.forFeature([CategoryEntity, CategoryRequestEntity])],
  controllers: [CategoriesController, AdminCategoryRequestsController],
  providers: [CategoriesService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
