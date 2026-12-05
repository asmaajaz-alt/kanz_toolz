import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiUnauthorizedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { DeliveryTasksService } from '../services/delivery-tasks.service';
import { AdminDeliveryTaskQuery, AssignDeliveryEmployeeDto, DeliveryTaskQuery } from '../dto/delivery-task.dto';

const detailResponse = { description: 'Task details with its delivery address snapshot, when present' };

@ApiTags('Delivery tasks')
@ApiBearerAuth()
@Roles('EMPLOYEE')
@Permissions('employee.task.read')
@Controller({ path: 'delivery/tasks', version: '1' })
export class EmployeeDeliveryTasksController {
  constructor(private readonly tasks: DeliveryTasksService) {}

  @Get()
  @ApiOperation({ summary: 'List tasks assigned to the active employee' })
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: DeliveryTaskQuery) {
    return this.tasks.list(query, user.sub);
  }

  @Get(':taskId')
  @ApiOkResponse(detailResponse)
  @ApiOperation({ summary: 'Read one task assigned to the active employee' })
  detail(@CurrentUser() user: AccessTokenPayload, @Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.tasks.detail(taskId, user.sub);
  }
}

@ApiTags('Admin / Delivery tasks')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller({ path: 'admin', version: '1' })
export class AdminDeliveryTasksController {
  constructor(private readonly tasks: DeliveryTasksService) {}

  @Get('delivery/tasks')
  @ApiOperation({ summary: 'List delivery tasks by type, status or assignment' })
  list(@Query() query: AdminDeliveryTaskQuery) {
    return this.tasks.list(query);
  }

  @Get('delivery/tasks/:taskId')
  @ApiOkResponse(detailResponse)
  @ApiOperation({ summary: 'Inspect a delivery task' })
  detail(@Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.tasks.detail(taskId);
  }

  @Patch('orders/:orderId/delivery-assignment')
  @ApiOperation({ summary: 'Assign one employee to every outbound task on a pending order' })
  @ApiOkResponse({ description: 'Outbound tasks assigned', schema: { type: 'object', required: ['data'],
    properties: { data: { type: 'object', required: ['orderId', 'employeeId', 'taskIds'], properties: {
      orderId: { type: 'string', format: 'uuid' }, employeeId: { type: 'string', format: 'uuid' },
      taskIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
    } } },
  } })
  @ApiBadRequestResponse({ description: 'Invalid order or employee identifier' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Admin role or employee eligibility required' })
  @ApiNotFoundResponse({ description: 'Order or employee not found' })
  @ApiConflictResponse({ description: 'Order or tasks are ineligible, or an outbound assignment already exists' })
  assign(
    @CurrentUser() user: AccessTokenPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: AssignDeliveryEmployeeDto,
  ) {
    return this.tasks.assignOutbound(orderId, input.employeeId, user.sub);
  }
}
