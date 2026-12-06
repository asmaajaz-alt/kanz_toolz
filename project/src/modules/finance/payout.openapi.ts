import { applyDecorators } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { payoutMethods, payoutStatuses } from '../../database/enums';

const text = { type: 'string' };
export const payoutUuid = { ...text, format: 'uuid' };
const date = { ...text, format: 'date-time' };
const money = { ...text, description: 'SYP decimal amount' };
const currency = { ...text, enum: ['SYP'] };
const status = { ...text, enum: [...payoutStatuses] };
const method = { ...text, enum: [...payoutMethods] };
const nullable = (schema: SchemaObject): SchemaObject => ({ ...schema, nullable: true });
const object = (properties: Record<string, SchemaObject>, required = Object.keys(properties)): SchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false });
const base = {
  id: payoutUuid, amount: money, currency, payoutMethod: nullable(method), status,
  paymentReference: nullable(text), createdAt: date,
};

export const payoutRecord = object({
  ...base, ownerUserId: payoutUuid, orderId: payoutUuid, approvedBy: nullable(payoutUuid),
  approvedAt: nullable(date), paidAt: nullable(date), updatedAt: date,
});

export const payoutList = object({
  items: { type: 'array', items: payoutRecord }, nextCursor: nullable(text),
});

export const ownerEarnings = object({
  totals: object({ pending: money, approved: money, processing: money, paid: money, failed: money }),
  payouts: { type: 'array', items: object(base) },
  nextCursor: nullable(text),
});

export const payoutConfirmation = object({
  payoutId: payoutUuid, status: { ...text, enum: ['PAID'] }, amount: money, currency,
  method: { ...text, enum: ['CASH', 'ONLINE_MOCK'] }, paymentReference: nullable(text), paidAt: nullable(date),
});

export const confirmPayoutBody: SchemaObject = {
  oneOf: [
    object({
      method: { ...text, enum: ['CASH'] },
      cashReceivedConfirmed: { type: 'boolean', enum: [true], description: 'Required before recording a new cash disbursement. Attests the owner already received the full amount.' },
    }, ['method']),
    object({ method: { ...text, enum: ['ONLINE_MOCK'] } }),
  ],
};

export function PayoutOperation(summary: string, data: SchemaObject, conflict?: string) {
  const errors = {
    400: 'Invalid request, cursor or parameter',
    401: 'Authentication required',
    403: 'Required role missing',
    500: 'INTERNAL_ERROR',
    ...(conflict ? { 404: 'PAYOUT_NOT_FOUND', 409: conflict } : {}),
  };
  return applyDecorators(
    ApiOperation({ summary }),
    ApiResponse({ status: 200, description: 'Success', schema: object({ data }) }),
    ...Object.entries(errors).map(([status, description]) => ApiResponse({
      status: Number(status), description, schema: { $ref: '#/components/schemas/WorkingApiError' },
    })),
  );
}

export function PayoutPagination() {
  return applyDecorators(
    ApiQuery({ name: 'cursor', required: false, schema: text }),
    ApiQuery({ name: 'pageSize', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } }),
  );
}
