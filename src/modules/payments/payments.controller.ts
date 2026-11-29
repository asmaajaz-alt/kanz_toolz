import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/auth.decorators';
import { AccessTokenPayload } from '../auth/interfaces';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@ApiBearerAuth()
@Controller({ path: 'payments', version: '1' })
@Roles('CLIENT')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':paymentId/online-mock/confirm')
  @HttpCode(HttpStatus.OK)
  confirmOnlineMock(
    @CurrentUser() user: AccessTokenPayload,
    @Param('paymentId') paymentId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.confirmOnlineMock(user.sub, paymentId, idempotencyKey);
  }
}
