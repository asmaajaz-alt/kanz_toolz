import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateAdminAccountDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;

  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  initialPassword!: string;
}

export class UpdateAdminAccountDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;
}

export class SetAdminAccountStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status!: 'ACTIVE' | 'SUSPENDED';
}
