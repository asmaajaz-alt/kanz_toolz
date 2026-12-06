import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const accountStatuses = ['ACTIVE', 'SUSPENDED'] as const;
export const managementDefaultLimit = 25;
export const managementMaxLimit = 100;

export class ManagementListQuery {
  @ApiPropertyOptional({ description: 'Opaque nextCursor from an earlier response with the same filters.', maxLength: 128 })
  @ValidateIf((_object, value) => value !== undefined)
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  cursor?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: managementMaxLimit, default: managementDefaultLimit })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : value)
  @IsInt()
  @Min(1)
  @Max(managementMaxLimit)
  limit: number = managementDefaultLimit;

  @ApiPropertyOptional({ description: 'Trimmed case-insensitive literal substring. Wildcards are treated as text.', maxLength: 120 })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  search?: string;
}

export class AdminListQuery extends ManagementListQuery {
  @ApiPropertyOptional({ enum: accountStatuses })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(accountStatuses)
  status?: (typeof accountStatuses)[number];
}

export class EmployeeListQuery extends ManagementListQuery {
  @ApiPropertyOptional({ type: Boolean })
  @Transform(({ value }: { value: unknown }) => value === 'true' ? true : value === 'false' ? false : value)
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Trimmed, case-insensitive exact match.', maxLength: 100 })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  jobTitle?: string;
}

export class CreateAdminRequest {
  @ApiProperty({ minLength: 2, maxLength: 150 })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;

  @ApiProperty({ pattern: '^\\+[1-9]\\d{7,14}$' })
  @Transform(trim)
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @ApiProperty({ format: 'password', writeOnly: true, minLength: 12, maxLength: 72, description: 'Must fit within 72 UTF-8 bytes.' })
  @IsString()
  @Matches(/\S/)
  @MinLength(12)
  @MaxLength(72)
  password!: string;
}

export class UpdateAdminRequest {
  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName?: string;

  @ApiPropertyOptional({ enum: accountStatuses })
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(accountStatuses)
  status?: (typeof accountStatuses)[number];
}

class EmployeeOptions {
  @ApiPropertyOptional({ type: String, nullable: true, minLength: 1, maxLength: 100 })
  @Transform(trim)
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  jobTitle?: string | null;

  @ApiPropertyOptional({ type: Boolean })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateEmployeeRequest extends EmployeeOptions {
  @ApiPropertyOptional({ minLength: 1, maxLength: 50, description: 'Stored verbatim and case-sensitive.' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  employeeCode?: string;
}

export class CreateEmployeeRequest extends EmployeeOptions {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  userId!: string;

  @ApiProperty({ minLength: 1, maxLength: 50, description: 'Stored verbatim and case-sensitive.' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(50)
  employeeCode!: string;
}