import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { deliveryAddressSnapshotSchema } from '../../customer-orders.openapi';
import { QuotesService } from '../services/quotes.service';

const uuid = { type: 'string', format: 'uuid' };
const money = { type: 'string', description: 'SYP decimal amount' };
const date = { type: 'string', format: 'date-time', nullable: true };
const quoteEnvelope = { type: 'object', properties: { data: { type: 'object', properties: {
  id: uuid, cartId: uuid, status: { type: 'string', enum: ['PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED'] },
  currency: { type: 'string', enum: ['SYP'] }, expiresAt: date,
  rentalTotal: money, insuranceTotal: money, deliveryZoneId: uuid, deliveryFee: money, totalAmount: money,
  technician: { type: 'object', properties: { requested: { type: 'boolean' }, start: date, end: date, fee: money } },
  items: { type: 'array', items: { type: 'object', properties: {
    id: uuid, cartLineId: uuid, unitId: uuid, variantId: uuid, ownerUserId: { ...uuid, nullable: true },
    rentalStart: date, rentalEnd: date,
    deliveryAddress: { anyOf: [deliveryAddressSnapshotSchema, { type: 'null' }] },
    rentalAmount: money, insuranceAmount: money, commissionRate: { type: 'string' },
    platformCommission: money, ownerAmount: money,
  } } },
} } } };

@ApiTags('Quotes')
@ApiBearerAuth()
@Controller({ path: 'quotes', version: '1' })
@Roles('CLIENT')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  @ApiCreatedResponse({ description: 'Quote valid for 30 minutes', schema: quoteEnvelope })
  @ApiOperation({
    summary: 'Create a rental quote from the current cart',
    description: 'Snapshots server-side rental, insurance, delivery, and technician amounts for the selected units. It does not create an order, payment, or booking.',
  })
  create(@CurrentUser() user: AccessTokenPayload) {
    return this.quotes.create(user.sub);
  }

  @Get(':quoteId')
  @ApiOkResponse({ description: 'Owned historical quote', schema: quoteEnvelope })
  @ApiOperation({ summary: 'Read a rental quote owned by the current client' })
  get(
    @CurrentUser() user: AccessTokenPayload,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
  ) {
    return this.quotes.get(user.sub, quoteId);
  }
}
