import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsUUID,
  ValidateIf,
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
