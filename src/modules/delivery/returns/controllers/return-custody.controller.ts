import { Body, Controller, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiUnauthorizedResponse, ApiExtraModels, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { AssignDeliveryEmployeeDto } from '../../tasks/dto/delivery-task.dto';
import { ReturnPickupDto, ReturnUnitDto, ReturnUnitEvidenceDto } from '../dto/return-unit.dto';
import { ReturnCustodyService } from '../services/return-custody.service';

@ApiTags('Return custody')
@ApiExtraModels(ReturnUnitEvidenceDto)
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Required role, permission or assignment is missing' })
@ApiBadRequestResponse({ description: 'Invalid path ID or request body' })
@ApiNotFoundResponse({ description: 'Order or task not found' })
@ApiConflictResponse({ description: 'Required state or evidence is missing, or the operation was already recorded' })
@Roles('EMPLOYEE')
@Permissions('employee.task.update')
@Controller({ path: 'delivery/tasks', version: '1' })
export class ReturnCustodyController {
  constructor(private readonly returns: ReturnCustodyService) {}

  @Patch(':taskId/return-pickup')
  @ApiOperation({ summary: 'Record pickup and inspection. The final successful pickup automatically records RETURNED and QUALITY_CHECKED.' })
  @ApiOkResponse({ schema: { properties: { data: { $ref: '#/components/schemas/ReturnUnitEvidenceDto' } } } })
  pickup(@CurrentUser() user: AccessTokenPayload, @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() input: ReturnPickupDto): Promise<ReturnUnitEvidenceDto> {
    return this.returns.record(taskId, user.sub, input, input.outcome);
  }

  @Patch(':taskId/company-arrival')
  @ApiOperation({ summary: 'Complete physical custody tracking independently of the customer order status.' })
  @ApiOkResponse({ schema: { properties: { data: { $ref: '#/components/schemas/ReturnUnitEvidenceDto' } } } })
  arrival(@CurrentUser() user: AccessTokenPayload, @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() input: ReturnUnitDto): Promise<ReturnUnitEvidenceDto> {
    return this.returns.record(taskId, user.sub, input, 'EMPLOYEE_RECEIVED');
  }
}

@ApiTags('Admin / Return custody')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({ description: 'Required role, permission or assignment is missing' })
@ApiBadRequestResponse({ description: 'Invalid path ID or request body' })
@ApiNotFoundResponse({ description: 'Order or task not found' })
@ApiConflictResponse({ description: 'Required state or evidence is missing, or the operation was already recorded' })
@ApiExtraModels(ReturnUnitEvidenceDto)
@Roles('ADMIN')
@Controller({ path: 'admin', version: '1' })
export class AdminReturnCustodyController {
  constructor(private readonly returns: ReturnCustodyService) {}

  @Patch('orders/:orderId/return-assignment')
  @ApiOperation({ summary: 'Assign one employee to all return tasks on the order' })
  @ApiOkResponse({ schema: { properties: { data: { type: 'object', properties: {
    orderId: { type: 'string', format: 'uuid' }, employeeId: { type: 'string', format: 'uuid' },
    taskIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
  } } } } })
  assign(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: AssignDeliveryEmployeeDto) {
    return this.returns.assign(orderId, user.sub, input.employeeId);
  }
}
