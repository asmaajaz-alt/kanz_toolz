import { applyDecorators, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { Equals, IsIn, IsUUID } from 'class-validator';
import { technicianReservationStatuses } from '../../../database/enums';
import { Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { technicianOutcomes, TechnicianVisitsService } from '../services/technician-visits.service';
import { failedFeeDispositions } from '../technician-refunds';

class AssignTechnicianDto {
  @IsUUID()
  technicianId!: string;
}

class VisitOutcomeDto {
  @IsIn(technicianOutcomes)
  outcome!: (typeof technicianOutcomes)[number];
}

class ConfirmTechnicianCashRefundDto {
  @Equals(true)
  cashDisbursed!: true;
}

const text = { type: 'string' };
const uuid = { ...text, format: 'uuid' };
const date = { ...text, format: 'date-time' };
const nullable = (schema: SchemaObject): SchemaObject => ({ ...schema, nullable: true });
const object = (properties: Record<string, SchemaObject>): SchemaObject =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const visit = {
  orderId: uuid, startsAt: date, endsAt: date, status: { ...text, enum: [...technicianReservationStatuses] },
};
const evidence = { outcome: { ...text, enum: [...technicianOutcomes] }, submittedAt: date };
const feeDecision = nullable(object({
  disposition: { ...text, enum: [...failedFeeDispositions] }, amount: text, decidedAt: date,
}));
const refund = object({
  amount: text, method: { ...text, enum: ['CASH', 'ONLINE_MOCK'] },
  refundReference: nullable(text), refundedAt: date,
});
const address = nullable({
  type: 'object',
  properties: Object.fromEntries([
    'label', 'recipientName', 'recipientPhone', 'country', 'city', 'area', 'street', 'building',
    'floor', 'apartment', 'latitude', 'longitude', 'additionalDirections',
  ].map((key) => [key, nullable(text)])),
  additionalProperties: false,
});

function VisitOperation(summary: string, schema: SchemaObject, conflict?: string, body?: SchemaObject) {
  const errors = {
    400: 'Invalid UUID or request body', 401: 'Authentication required',
    403: 'Required role missing', 404: 'Visit missing or outside caller scope',
    ...(conflict ? { 409: conflict } : {}), 500: 'INTERNAL_ERROR',
  };
  return applyDecorators(
    ApiOperation({ summary }),
    ApiParam({ name: 'orderId', required: true, schema: uuid }),
    ApiResponse({ status: 200, description: 'Success', schema: object({ data: schema }) }),
    ...Object.entries(errors).map(([status, description]) => ApiResponse({
      status: Number(status), description, schema: { $ref: '#/components/schemas/WorkingApiError' },
    })),
    ...(body ? [ApiBody({ schema: body })] : []),
  );
}

@ApiTags('Admin / Technician visits')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller({ path: 'admin/orders/:orderId/technician-visit', version: '1' })
export class AdminTechnicianVisitsController {
  constructor(private readonly visits: TechnicianVisitsService) {}

  @Get()
  @VisitOperation('Review a technician reservation, assignments, evidence and refund', object({
    ...visit, id: uuid, technicianId: nullable(uuid), assignedBy: nullable(uuid), assignedAt: nullable(date), fee: text,
    history: { type: 'array', items: object({
      previousTechnicianId: nullable(uuid), technicianId: uuid, assignedBy: uuid, assignedAt: date,
    }) },
    evidence: nullable(object(evidence)), refund: nullable(refund), feeDecision,
  }))
  review(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.visits.review(orderId);
  }

  @Patch('assignment')
  @VisitOperation('Assign or reassign a technician independently of delivery', object({
    orderId: uuid, technicianId: uuid, assignedAt: date, status: { ...text, enum: ['CONFIRMED'] },
  }), 'TECHNICIAN_VISIT_NOT_ASSIGNABLE, TECHNICIAN_NOT_ELIGIBLE or TECHNICIAN_WINDOW_CONFLICT', object({ technicianId: uuid }))
  assign(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AccessTokenPayload, @Body() input: AssignTechnicianDto) {
    return this.visits.assign(orderId, input.technicianId, user.sub);
  }

  @Post('cash-refund')
  @HttpCode(200)
  @VisitOperation('Confirm actual full cash disbursement for a failed visit', refund,
    'FAILED_TECHNICIAN_VISIT_REQUIRED, NO_REFUND_DUE, ORIGINAL_PAID_PAYMENT_REQUIRED, ORIGINAL_CASH_COLLECTION_REQUIRED or CASH_REFUND_NOT_APPLICABLE',
    object({ cashDisbursed: { type: 'boolean', enum: [true] } }))
  confirmCashRefund(
    @Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AccessTokenPayload,
    @Body() input: ConfirmTechnicianCashRefundDto,
  ) {
    return this.visits.confirmCashRefund(orderId, user.sub, input.cashDisbursed);
  }
}

@ApiTags('Technician visits')
@ApiBearerAuth()
@Roles('EMPLOYEE')
@Controller({ path: 'technician/orders/:orderId/visit', version: '1' })
export class TechnicianVisitsController {
  constructor(private readonly visits: TechnicianVisitsService) {}

  @Get()
  @VisitOperation('Read a visit assigned to the caller’s active technician profile', object({
    ...visit, outcome: nullable(evidence.outcome), submittedAt: nullable(date), address,
  }))
  detail(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AccessTokenPayload) {
    return this.visits.detail(orderId, user.sub);
  }

  @Post('completion')
  @HttpCode(200)
  @VisitOperation('Record the assigned technician’s immutable visit outcome', object({ ...evidence, feeDecision }),
    'TECHNICIAN_OUTCOME_ALREADY_RECORDED, TECHNICIAN_VISIT_NOT_CONFIRMED, ORIGINAL_TECHNICIAN_PAYMENT_REQUIRED, ORIGINAL_CASH_COLLECTION_REQUIRED or MOCK_REFUND_CONFIRMATION_FAILED',
    object({ outcome: evidence.outcome }))
  complete(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AccessTokenPayload, @Body() input: VisitOutcomeDto) {
    return this.visits.complete(orderId, user.sub, input.outcome);
  }
}
