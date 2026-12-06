import { Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/current-user.decorator';
import { Permissions, Roles } from '../../auth/auth.decorators';
import { AccessTokenPayload } from '../../auth/interfaces';
import { InsuranceSettlementService } from '../services/insurance-settlement.service';
import { SettleInsuranceDto } from '../dto/settle-insurance.dto';

@ApiTags('Insurance settlement')
@ApiBearerAuth()
@Roles('EMPLOYEE')
@Permissions('employee.task.update')
@Controller({ path: 'orders', version: '1' })
export class InsuranceSettlementController {
  constructor(private readonly settlements: InsuranceSettlementService) {}

  @Post(':orderId/items/:orderItemId/insurance/settle')
  @HttpCode(200)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Settle the assigned unit from its pickup decision. Close the order automatically when customer prerequisites are complete.' })
  @ApiOkResponse({ description: 'Recorded settlement or unchanged idempotent replay', schema: { properties: {
    data: { type: 'object', properties: {
      id: { type: 'string', format: 'uuid' }, orderItemId: { type: 'string', format: 'uuid' },
      conditionReportId: { type: 'string', format: 'uuid' }, unitId: { type: 'string', format: 'uuid' },
      decision: { type: 'string', enum: ['GOOD', 'NOT_GOOD'] },
      amount: { type: 'string' }, currency: { type: 'string', enum: ['SYP'] },
      originalPaymentMethod: { type: 'string', enum: ['CASH', 'ONLINE_MOCK'] },
      refundMethod: { type: 'string', enum: ['CASH', 'ONLINE_MOCK'], nullable: true },
      refundReference: { type: 'string', nullable: true }, settledAt: { type: 'string', format: 'date-time' },
    } },
  } } })
  @ApiBadRequestResponse({ description: 'Invalid body, identifier or idempotency header' })
  @ApiForbiddenResponse({ description: 'Active assigned employee with task update permission required' })
  @ApiNotFoundResponse({ description: 'Order or item not found' })
  @ApiConflictResponse({ description: 'Invalid settlement state, refund evidence, or idempotency conflict' })
  settle(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('orderItemId', ParseUUIDPipe) itemId: string, @Body() input: SettleInsuranceDto,
    @Headers('idempotency-key') key?: string) {
    return this.settlements.settle(orderId, itemId, user.sub, input, key);
  }
}
