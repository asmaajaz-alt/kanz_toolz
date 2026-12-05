import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { orderStatuses } from '../../../../database/enums';

export class OrderListQuery {
  @ApiPropertyOptional({ enum: [...orderStatuses] })
  @IsOptional()
  @IsIn(orderStatuses)
  status?: (typeof orderStatuses)[number];

  @ApiPropertyOptional({ maxLength: 255, description: 'Opaque cursor from the preceding page with the same status filter.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;
}
