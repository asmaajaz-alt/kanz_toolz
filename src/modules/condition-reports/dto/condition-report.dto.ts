import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { conditionGrades, insuranceDecisions } from '../../../database/enums';

export class ConditionFindingsDto {
  @ApiProperty({ enum: [...conditionGrades], description: 'A missing physical unit is recorded in return pickup.' })
  @IsIn(conditionGrades)
  conditionGrade!: (typeof conditionGrades)[number];

  @ApiPropertyOptional({ type: [String], maxItems: 40 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  damageFindings?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 40 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  missingComponents?: string[];

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  conditionDescription?: string;
}

export class CreateConditionReportDto extends ConditionFindingsDto {
  @ApiProperty({ enum: ['PRE_DELIVERY'] })
  @IsIn(['PRE_DELIVERY'])
  stage!: 'PRE_DELIVERY';
}

export class ReturnInspectionDto extends ConditionFindingsDto {
  @ApiProperty({ enum: [...insuranceDecisions] })
  @IsIn(insuranceDecisions)
  insuranceDecision!: (typeof insuranceDecisions)[number];
}
