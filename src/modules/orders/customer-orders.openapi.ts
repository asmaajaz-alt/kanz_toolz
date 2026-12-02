import { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { insuranceStatuses, orderItemStatuses, orderStatuses, packageTypes, paymentMethods,
  paymentStatuses, taskStatuses, insuranceDecisions, technicianReservationStatuses } from '../../database/enums';

const string = { type: 'string' };
const uuid = { ...string, format: 'uuid' };
const date = { ...string, format: 'date-time' };
const money = { ...string, description: 'SYP decimal amount' };
const nullable = (schema: SchemaObject): SchemaObject => ({ ...schema, nullable: true });
const enumeration = (values: readonly string[]): SchemaObject => ({ ...string, enum: [...values] });
const object = (properties: Record<string, SchemaObject>): SchemaObject =>
  ({ type: 'object', properties, required: Object.keys(properties) });
const array = (items: SchemaObject): SchemaObject => ({ type: 'array', items });

export const deliveryAddressSnapshotSchema = object({
  id: uuid, label: nullable(string), recipientName: nullable(string), recipientPhone: nullable(string),
  country: nullable(string), city: string, area: string, street: nullable(string), building: nullable(string),
  floor: nullable(string), apartment: nullable(string), latitude: nullable(string), longitude: nullable(string),
  additionalDirections: nullable(string),
});

const summary = {
  id: uuid, orderNumber: string, status: enumeration(orderStatuses), rentalTotal: money, insuranceTotal: money,
  deliveryZoneId: uuid, deliveryFee: money, technicianRequested: { type: 'boolean' }, technicianFee: money,
  totalAmount: money, currency: enumeration(['SYP']), createdAt: date, confirmedAt: nullable(date),
  completedAt: nullable(date),
};
const period = { rentalStart: date, rentalEnd: date };
const item = object({
  id: uuid, unitId: uuid, variantId: uuid, status: enumeration(orderItemStatuses), ...period,
  rentalPrice: money, insuranceAmount: money, insuranceStatus: enumeration(insuranceStatuses),
  returnTaskStatus: nullable(enumeration(taskStatuses)), returnInspectionRecorded: { type: 'boolean' },
  settlement: nullable(object({ decision: enumeration(insuranceDecisions), amount: money,
    refundMethod: nullable(enumeration(paymentMethods)), settledAt: date })),
});

export const orderListEnvelope = object({
  data: object({ items: array(object(summary)), nextCursor: nullable(string) }),
});

export const orderDetailEnvelope = object({
  data: object({
    ...summary,
    technicianVisit: nullable(object({
      startsAt: date, endsAt: date, status: enumeration(technicianReservationStatuses), assignedAt: nullable(date),
    })),
    lines: array(object({
      id: uuid, packageId: nullable(uuid), lineName: nullable(string), packageType: enumeration(packageTypes),
      ...period, deliveryAddressId: nullable(uuid), deliveryAddressSnapshot: nullable(deliveryAddressSnapshotSchema), items: array(item),
    })),
    history: array(object({
      id: uuid, fromStatus: nullable(enumeration(orderStatuses)), toStatus: enumeration(orderStatuses), createdAt: date,
    })),
    payment: nullable(object({
      id: uuid, status: enumeration(paymentStatuses), paymentMethod: enumeration(paymentMethods),
      amount: money, currency: enumeration(['SYP']), paidAt: nullable(date),
      amountDue: nullable({ type: 'string', description: 'Pending net SYP amount after any failed technician fee decision' }),
    })),
  }),
});
