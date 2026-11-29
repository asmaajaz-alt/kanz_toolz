import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CategoryRequestStatus } from '../entities/categories.entities';

export class CreateCategoryRequestDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
}

export class CreateCategoryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReviewCategoryRequestDto {
  @IsIn(['APPROVED', 'REJECTED'])
  status!: Extract<CategoryRequestStatus, 'APPROVED' | 'REJECTED'>;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  rejectionReason?: string;
}
