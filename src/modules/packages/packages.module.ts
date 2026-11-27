import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PackageEntity, PackageItemEntity } from './entities/packages.entities';

@Module({
  imports: [TypeOrmModule.forFeature([PackageEntity, PackageItemEntity])],
})
export class PackagesModule {}
