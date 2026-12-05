import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiHeader,
  ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/current-user.decorator';
import { Roles } from '../../auth/auth.decorators';
import { AccessTokenPayload } from '../../auth/interfaces';
import { PaymentsService } from '../services/payments.service';

@ApiTags('Payments')
@ApiBearerAuth()
@Controller({ path: 'payments', version: '1' })
@Roles('CLIENT')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post(':paymentId/online-mock/confirm')
  @ApiOperation({ summary: 'Confirm an owned ONLINE_MOCK payment' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Replay the same confirmation with the same key.', schema: { type: 'string', maxLength: 255 } })
  @ApiOkResponse({ description: 'Payment confirmed or replayed', schema: { type: 'object', required: ['data'], properties: {
    data: { type: 'object', required: ['id', 'orderId', 'amount', 'currency', 'paymentMethod', 'status', 'transactionReference', 'paidAt'], properties: {
      id: { type: 'string', format: 'uuid' }, orderId: { type: 'string', format: 'uuid' },
      amount: { type: 'string' }, currency: { type: 'string', enum: ['SYP'] },
      paymentMethod: { type: 'string', enum: ['ONLINE_MOCK'] }, status: { type: 'string', enum: ['PAID'] },
      transactionReference: { type: 'string', nullable: true }, paidAt: { type: 'string', format: 'date-time', nullable: true },
    } },
  } } })
  @ApiBadRequestResponse({ description: 'Invalid or missing idempotency key' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'CLIENT role required' })
  @ApiNotFoundResponse({ description: 'Payment missing or owned by another customer' })
  @ApiConflictResponse({ description: 'Idempotency conflict or payment cannot be confirmed' })
  @ApiUnprocessableEntityResponse({ description: 'Payment method or linked order is ineligible' })
  @HttpCode(HttpStatus.OK)
  confirmOnlineMock(
    @CurrentUser() user: AccessTokenPayload,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.confirmOnlineMock(user.sub, paymentId, idempotencyKey);
  }
}
