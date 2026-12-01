import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/auth.decorators';
import { AccessTokenPayload } from '../auth/interfaces';
import { ConfirmPayoutDto } from './dto/payout.dto';
import { FinanceService } from './finance.service';

@ApiTags('Admin / Payouts')
@ApiBearerAuth()
@Controller({ path: 'admin/payouts', version: '1' })
@Roles('ADMIN')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.finance.listPayouts(query);
  }

  @Patch(':payoutId/approve')
  approve(
    @CurrentUser() user: AccessTokenPayload,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    return this.finance.approvePayout(user.sub, payoutId);
  }

  @Post(':payoutId/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentUser() user: AccessTokenPayload,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() input: ConfirmPayoutDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.finance.confirmPayout(user.sub, payoutId, input, idempotencyKey);
  }
}
