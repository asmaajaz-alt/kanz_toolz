import { Body, Controller, Headers, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiHeader,
  ApiNotFoundResponse, ApiOperation, ApiProperty, ApiTags,
} from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { CheckoutService } from '../services/checkout.service';

class ConfirmCheckoutDto {
  @ApiProperty({ enum: ['CASH', 'ONLINE_MOCK'] })
  @IsIn(['CASH', 'ONLINE_MOCK'])
  paymentMethod!: 'CASH' | 'ONLINE_MOCK';
}

@ApiTags('Checkout')
@ApiBearerAuth()
@Roles('CLIENT')
@Controller({ path: 'quotes', version: '1' })
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post(':quoteId/confirm')
  @ApiOperation({ summary: 'Confirm an owned quote, collect ONLINE_MOCK immediately or leave CASH pending for handover' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, schema: { type: 'string', maxLength: 255 } })
  @ApiCreatedResponse({ description: 'Created or replayed order with its checkout payment status', schema: {
    type: 'object', required: ['data'], properties: { data: { type: 'object',
      required: ['orderId', 'orderNumber', 'status', 'quoteId', 'payment'], properties: {
        orderId: { type: 'string', format: 'uuid' }, quoteId: { type: 'string', format: 'uuid' },
        orderNumber: { type: 'string' }, status: { type: 'string', enum: ['PENDING'] },
        payment: { type: 'object', required: ['id', 'method', 'amount', 'currency', 'status'], properties: {
          id: { type: 'string', format: 'uuid' }, method: { type: 'string', enum: ['CASH', 'ONLINE_MOCK'] },
          amount: { type: 'string' }, currency: { type: 'string', enum: ['SYP'] }, status: { type: 'string', enum: ['PENDING', 'PAID'] },
        } },
      },
    } },
  } })
  @ApiBadRequestResponse({ description: 'Malformed quote identifier, payment method or idempotency key' })
  @ApiNotFoundResponse({ description: 'Quote missing or outside caller scope' })
  @ApiConflictResponse({ description: 'Quote expired, consumed, unavailable or idempotency conflict' })
  confirm(
    @CurrentUser() user: AccessTokenPayload,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
    @Body() input: ConfirmCheckoutDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.checkout.confirm(user.sub, quoteId, input.paymentMethod, key);
  }
}
