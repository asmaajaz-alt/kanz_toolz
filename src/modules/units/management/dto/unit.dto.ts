import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const conditionGrades = ['EXCELLENT', 'GOOD', 'FAIR', 'DAMAGED'] as const;

export class CreateUnitDto {
  @IsUUID()
  variantId!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  rentalPrice!: number;

  @IsOptional()
  @IsIn(conditionGrades)
  conditionGrade?: (typeof conditionGrades)[number];
}

export class CreateCompanyUnitDto extends CreateUnitDto {
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  mediaIds?: string[];
}

export class ReplaceUnitMediaDto {
  @IsArray()
  @IsUUID('all', { each: true })
  mediaIds!: string[];
}

export class UpdateUnitDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsIn(conditionGrades)
  conditionGrade?: (typeof conditionGrades)[number];
}

export class RequestUnitPriceDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  requestedPrice!: number;
}

export class ReviewUnitDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rejectionReason?: string;
}

export class ReviewUnitPriceDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rejectionReason?: string;
}
