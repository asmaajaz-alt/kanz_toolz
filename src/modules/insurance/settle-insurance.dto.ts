import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class SettleInsuranceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  conditionReportId!: string;

  @ApiPropertyOptional({ description: 'True only after the customer received the full refund in cash from company funds.' })
  @IsOptional()
  @IsBoolean()
  cashReceivedConfirmed?: boolean;
}
