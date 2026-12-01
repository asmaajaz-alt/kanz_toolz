import { Controller, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/auth.decorators';
import { AccessTokenPayload } from '../auth/interfaces';
import { OrderLifecycleService } from './order-lifecycle.service';

@ApiTags('Admin / Order lifecycle')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller({ path: 'admin/orders', version: '1' })
export class OrderLifecycleController {
  constructor(private readonly lifecycle: OrderLifecycleService) {}

  @Patch(':orderId/returned')
  @ApiOperation({ summary: 'Mark an order returned after every unit has completed verified company custody' })
  @ApiForbiddenResponse({ description: 'Active and verified ADMIN required' })
  @ApiConflictResponse({ description: 'Order is outside RECEIVED or complete return evidence is missing' })
  @ApiOkResponse({ schema: { properties: { data: { type: 'object', properties: {
    orderId: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['RETURNED'] },
  } } } } })
  markReturned(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.lifecycle.recordReturned(orderId, user.sub);
  }
}
