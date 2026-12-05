import { Module } from '@nestjs/common';
import { ConditionReportsController } from './controllers/condition-reports.controller';
import { ConditionReportsService } from './services/condition-reports.service';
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
  controllers: [ConditionReportsController],
  providers: [ConditionReportsService],
  exports: [ConditionReportsService],
})
export class ConditionReportsModule {}
