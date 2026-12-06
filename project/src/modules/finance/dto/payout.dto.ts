import { IsBoolean, IsIn, ValidateIf } from 'class-validator';

export class ConfirmPayoutDto {
  @IsIn(['CASH', 'ONLINE_MOCK'])
  method!: 'CASH' | 'ONLINE_MOCK';

  @ValidateIf((_input: ConfirmPayoutDto, value: unknown) => value !== undefined)
  @IsBoolean()
  cashReceivedConfirmed?: boolean;
}
