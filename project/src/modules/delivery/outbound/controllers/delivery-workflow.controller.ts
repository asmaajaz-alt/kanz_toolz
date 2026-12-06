import { Body, Controller, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiUnauthorizedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { DeliveryWorkflowService } from '../services/delivery-workflow.service';
import { DispatchOrderDto, HandoverOrderDto } from '../dto/delivery-workflow.dto';

const outboundCommandResponse = { properties: { data: { type: 'object', properties: {
  orderId: { type: 'string', format: 'uuid' }, status: { type: 'string', enum: ['SENT', 'RECEIVED'] },
  taskIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
} } } };

@ApiTags('Outbound delivery')
@ApiOkResponse({ schema: outboundCommandResponse })
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Required role, permission or assignment is missing' })
@ApiBadRequestResponse({ description: 'Invalid path ID or request body' })
@ApiNotFoundResponse({ description: 'Order or task not found' })
@ApiConflictResponse({ description: 'Required state or evidence is missing, or the operation was already recorded' })
@Roles('EMPLOYEE')
@Permissions('employee.task.update')
@Controller({ path: 'delivery/orders', version: '1' })
export class DeliveryWorkflowController {
  constructor(private readonly workflow: DeliveryWorkflowService) {}

  @Patch(':orderId/dispatch')
  @ApiOperation({ summary: 'Dispatch all outbound tasks on the assigned order' })
  dispatch(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: DispatchOrderDto) {
    return this.workflow.dispatch(orderId, user.sub, input.companyLocationId);
  }

  @Patch(':orderId/handover')
  @ApiOperation({ summary: 'Record successful handover and any full cash collection' })
  handover(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: HandoverOrderDto) {
    return this.workflow.handover(orderId, user.sub, input);
  }
}
