import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateDeliveryZoneAreaDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(150)
  area!: string;
}
