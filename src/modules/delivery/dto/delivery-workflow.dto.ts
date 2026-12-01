import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsOptional, IsUUID, Matches } from 'class-validator';

export class DispatchOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  companyLocationId!: string;
}

export class HandoverOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cashPaymentReceived?: boolean;

  @ApiPropertyOptional({ example: '50000.00' })
  @IsOptional()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  amount?: string;

  @ApiPropertyOptional({ enum: ['SYP'] })
  @IsOptional()
  @Equals('SYP')
  currency?: 'SYP';
}
