import { Type } from 'class-transformer';
import {
  IsArray,
  IsDefined,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { conditionGrades } from '../../../../database/enums';
import { CursorQueryDto } from '../../../../common/pagination/cursor-pagination';
import { publicationRequestStatuses } from '../../entities/publication-request.entity';

export class CreatePublicationRequestDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsIn(conditionGrades)
  conditionGrade?: (typeof conditionGrades)[number];

  @IsOptional()
  @IsObject()
  specifications?: Record<string, unknown>;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  rentalPrice!: number;

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  mediaIds?: string[];
}

export class ListPublicationRequestsQueryDto extends CursorQueryDto {
  @IsOptional()
  @IsIn(publicationRequestStatuses)
  status?: (typeof publicationRequestStatuses)[number];
}

export class CategoryDecisionDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @ValidateIf((input: CategoryDecisionDto) => input.id === undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ValidateIf((input: CategoryDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
}

export class ProductDecisionDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @ValidateIf((input: ProductDecisionDto) => input.id === undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name?: string;

  @ValidateIf((input: ProductDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ValidateIf((input: ProductDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string;

  @ValidateIf((input: ProductDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  safetyInstructions?: string;
}

export class VariantDecisionDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @ValidateIf((input: VariantDecisionDto) => input.id === undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @ValidateIf((input: VariantDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  sku?: string | null;

  @ValidateIf((input: VariantDecisionDto) => input.id === undefined)
  @IsOptional()
  @IsObject()
  specifications?: Record<string, unknown> | null;
}

export class ReviewPublicationRequestDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rejectionReason?: string;

  @ValidateIf((input: ReviewPublicationRequestDto) => input.status === 'APPROVED')
  @IsDefined()
  @ValidateNested()
  @Type(() => CategoryDecisionDto)
  category?: CategoryDecisionDto;

  @ValidateIf((input: ReviewPublicationRequestDto) => input.status === 'APPROVED')
  @IsDefined()
  @ValidateNested()
  @Type(() => ProductDecisionDto)
  product?: ProductDecisionDto;

  @ValidateIf((input: ReviewPublicationRequestDto) => input.status === 'APPROVED')
  @IsDefined()
  @ValidateNested()
  @Type(() => VariantDecisionDto)
  variant?: VariantDecisionDto;
}
