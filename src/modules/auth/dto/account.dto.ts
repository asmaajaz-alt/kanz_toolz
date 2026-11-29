import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateProfileRequest {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName?: string;
}

export class UpdateOwnerDetailsRequest {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  businessName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  businessDescription?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  businessCity?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  businessArea?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  businessStreet?: string;

}

export class AddressInput {
  @IsOptional()
  @IsEnum(['HOME', 'WORK', 'OTHER'])
  addressType?: 'HOME' | 'WORK' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  area!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  street?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
