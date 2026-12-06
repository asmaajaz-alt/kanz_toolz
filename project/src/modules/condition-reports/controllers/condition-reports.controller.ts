import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permissions, Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { conditionGrades } from '../../../database/enums';
import { CreateConditionReportDto } from '../dto/condition-report.dto';
import { ConditionReportsService } from '../services/condition-reports.service';

const uuid = { type: 'string', format: 'uuid' };
const timestamp = { type: 'string', format: 'date-time' };
const reportSchema = { type: 'object', properties: {
  id: uuid, orderId: uuid, orderItemId: uuid, unitId: uuid, employeeId: uuid,
  actorUserId: { ...uuid, nullable: true }, pickupTaskId: { ...uuid, nullable: true },
  insuranceDecision: { type: 'string', enum: ['GOOD', 'NOT_GOOD'], nullable: true },
  stage: { type: 'string', enum: ['PRE_DELIVERY', 'RETURN'] },
  conditionGrade: { type: 'string', enum: [...conditionGrades] },
  damageFindings: { type: 'array', items: { type: 'string' } },
  missingComponents: { type: 'array', items: { type: 'string' } },
  conditionDescription: { type: 'string', nullable: true },
  notes: { type: 'string', nullable: true }, inspectedAt: timestamp, createdAt: timestamp,
  evidence: { type: 'array', items: { type: 'object', properties: {
    id: uuid, mimeType: { type: 'string', nullable: true }, fileSize: { type: 'string', nullable: true },
    uploadedBy: { ...uuid, nullable: true }, createdAt: timestamp,
  } } },
} };

@ApiTags('Condition reports')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Inspection permission or assigned task required' })
@ApiNotFoundResponse({ description: 'Order, item or report missing or outside caller scope' })
@Controller({ version: '1' })
export class ConditionReportsController {
  constructor(private readonly reports: ConditionReportsService) {}

  @Post('orders/:orderId/items/:orderItemId/condition-inspections')
  @Roles('EMPLOYEE')
  @Permissions('condition_report.create')
  @ApiOperation({ summary: 'Inspect the assigned item before dispatch' })
  @ApiConflictResponse({ description: 'Inspection already exists or pre-delivery custody prerequisite failed' })
  @ApiCreatedResponse({ schema: { properties: { data: reportSchema } } })
  create(@CurrentUser() user: AccessTokenPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('orderItemId', ParseUUIDPipe) itemId: string, @Body() input: CreateConditionReportDto) {
    return this.reports.create(orderId, itemId, user.sub, input);
  }

  @Get('orders/:orderId/condition-inspections')
  @Roles('ADMIN', 'EMPLOYEE')
  @Permissions('condition_report.read')
  @ApiOperation({ summary: 'List condition reports for the order within caller scope' })
  @ApiOkResponse({ schema: { properties: { data: { type: 'array', items: reportSchema } } } })
  list(@CurrentUser() user: AccessTokenPayload, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.reports.list(orderId, user.sub);
  }

  @Get('condition-inspections/:inspectionId')
  @Roles('ADMIN', 'EMPLOYEE')
  @Permissions('condition_report.read')
  @ApiOperation({ summary: 'Read one scoped inspection and its existing evidence metadata' })
  @ApiOkResponse({ schema: { properties: { data: reportSchema } } })
  detail(@CurrentUser() user: AccessTokenPayload, @Param('inspectionId', ParseUUIDPipe) id: string) {
    return this.reports.detail(id, user.sub);
  }
}
