import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { DeliveryTasksService } from './delivery-tasks.service';
import { AdminDeliveryTaskQuery, AssignDeliveryEmployeeDto, DeliveryTaskQuery } from './dto/delivery-task.dto';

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
  @ApiOperation({ summary: 'Inspect a delivery task' })
  detail(@Param('taskId', ParseUUIDPipe) taskId: string) {
    return this.tasks.detail(taskId);
  }

  @Patch('orders/:orderId/delivery-assignment')
  @ApiOperation({ summary: 'Assign one employee to every outbound task on a pending order' })
  @ApiConflictResponse({ description: 'Order or tasks are ineligible, or an outbound assignment already exists' })
  assign(
    @CurrentUser() user: AccessTokenPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() input: AssignDeliveryEmployeeDto,
  ) {
    return this.tasks.assignOutbound(orderId, input.employeeId, user.sub);
  }
}
