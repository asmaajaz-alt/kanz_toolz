import { IsString, MaxLength, MinLength } from 'class-validator';

export class DeviceTokenDto {
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  token!: string;
}
