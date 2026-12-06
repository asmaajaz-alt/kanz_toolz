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
import { ApiBearerAuth, ApiBody, ApiHeader, ApiParam, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { CurrentUser } from '../../auth/current-user.decorator';
import { Roles } from '../../auth/auth.decorators';
import { AccessTokenPayload } from '../../auth/interfaces';
import { ConfirmPayoutDto } from '../dto/payout.dto';
import { FinanceService } from '../services/finance.service';
import { confirmPayoutBody, payoutConfirmation, payoutList, PayoutOperation, PayoutPagination, payoutRecord, payoutUuid } from '../payout.openapi';

@ApiTags('Admin / Payouts')
@ApiBearerAuth()
@Controller({ path: 'admin/payouts', version: '1' })
@Roles('ADMIN')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get()
  @PayoutPagination()
  @PayoutOperation('List existing payout obligations as Admin', payoutList)
  list(@Query() query: CursorQueryDto) {
    return this.finance.listPayouts(query);
  }

  @Patch(':payoutId/approve')
  @ApiParam({ name: 'payoutId', schema: payoutUuid })
  @PayoutOperation('Approve a pending payout after verified original customer collection', payoutRecord,
    'ORIGINAL_CUSTOMER_COLLECTION_REQUIRED, PAYOUT_NOT_PENDING or LEGACY_PAYOUT_READ_ONLY')
  approve(
    @CurrentUser() user: AccessTokenPayload,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
  ) {
    return this.finance.approvePayout(user.sub, payoutId);
  }

  @Post(':payoutId/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'payoutId', schema: payoutUuid })
  @ApiHeader({ name: 'idempotency-key', required: true, schema: { type: 'string', minLength: 1, maxLength: 255 } })
  @ApiBody({ schema: confirmPayoutBody })
  @PayoutOperation('Select the supplier payout method and record disbursement after verified original customer collection', payoutConfirmation,
    'ORIGINAL_CUSTOMER_COLLECTION_REQUIRED, PAYOUT_NOT_APPROVED, PAYOUT_METHOD_MISMATCH, PAYOUT_AMOUNT_NOT_POSITIVE, IDEMPOTENCY_KEY_REUSED or IDEMPOTENCY_RESULT_UNAVAILABLE')
  confirm(
    @CurrentUser() user: AccessTokenPayload,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Body() input: ConfirmPayoutDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.finance.confirmPayout(user.sub, payoutId, input, idempotencyKey);
  }
}
