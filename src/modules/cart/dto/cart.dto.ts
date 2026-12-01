import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class AddCartItemDto {
  @IsUUID()
  unitId!: string;

  @IsDateString()
  rentalStart!: string;

  @IsDateString()
  rentalEnd!: string;
}

export class UpdateCartItemDto {
  @IsOptional()
  @IsDateString()
  rentalStart?: string;

  @IsOptional()
  @IsDateString()
  rentalEnd?: string;

  @IsOptional()
  @IsUUID()
  deliveryAddressId?: string;
}

export class PackageUnitSelectionDto {
  @IsUUID()
  packageItemId!: string;

  @IsUUID()
  unitId!: string;
}

export class AddCartPackageDto {
  @IsUUID()
  packageId!: string;

  @IsDateString()
  rentalStart!: string;

  @IsDateString()
  rentalEnd!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PackageUnitSelectionDto)
  units!: PackageUnitSelectionDto[];
}

export class UpdateCartDto {
  @IsBoolean()
  technicianRequested!: boolean;

  @ValidateIf((input: UpdateCartDto) => input.technicianRequested)
  @IsDateString()
  technicianStart?: string;

  @ValidateIf((input: UpdateCartDto) => input.technicianRequested)
  @IsDateString()
  technicianEnd?: string;
}
