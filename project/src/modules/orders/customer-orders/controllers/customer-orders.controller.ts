import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { CustomerOrdersService } from '../services/customer-orders.service';
import { OrderListQuery } from '../dto/order-list-query';
import { orderDetailEnvelope, orderListEnvelope } from '../../customer-orders.openapi';

@ApiTags('Orders')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'CLIENT role required' })
@ApiBadRequestResponse({ description: 'Invalid query, cursor or order ID' })
@Controller({ path: 'orders', version: '1' })
@Roles('CLIENT')
export class CustomerOrdersController {
  constructor(private readonly orders: CustomerOrdersService) {}

  @Get()
  @ApiOperation({ summary: 'List the authenticated customer’s orders' })
  @ApiOkResponse({ schema: orderListEnvelope })
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: OrderListQuery) {
    return this.orders.list(user.sub, query);
  }

  @Get(':orderId')
  @ApiOperation({ summary: 'Read an owned order and its status history' })
  @ApiOkResponse({ schema: orderDetailEnvelope })
  @ApiNotFoundResponse({ description: 'Order missing or owned by another customer' })
  detail(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.orders.detail(user.sub, orderId);
  }
}
