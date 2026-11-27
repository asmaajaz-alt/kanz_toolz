import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  ConditionReportEntity,
  ConditionReportMediaEntity,
} from './entities/condition-reports.entities';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ConditionReportEntity,
      ConditionReportMediaEntity,
    ]),
  ],
})
export class ConditionReportsModule {}
