import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CategoryEntity,
  CategoryRequestEntity,
} from './entities/categories.entities';

@Module({
  imports: [TypeOrmModule.forFeature([CategoryEntity, CategoryRequestEntity])],
})
export class CategoriesModule {}
