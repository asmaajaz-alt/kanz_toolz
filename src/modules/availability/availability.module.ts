import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UnitBlockEntity } from './entities/unit-block.entity';

@Module({
  imports: [TypeOrmModule.forFeature([UnitBlockEntity])],
})
export class AvailabilityModule {}
