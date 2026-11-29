import { IsIn } from 'class-validator';

export class ConfirmPayoutDto {
  @IsIn(['CASH', 'ONLINE_MOCK'])
  method!: 'CASH' | 'ONLINE_MOCK';
}
