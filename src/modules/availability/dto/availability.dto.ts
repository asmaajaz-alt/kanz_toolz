import { ArrayMinSize, IsArray, IsDateString, IsUUID } from 'class-validator';

export class CheckAvailabilityDto {
  @IsDateString()
  rentalStart!: string;

  @IsDateString()
  rentalEnd!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('all', { each: true })
  unitIds!: string[];
}
