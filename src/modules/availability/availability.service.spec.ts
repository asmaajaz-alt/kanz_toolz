import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { DataSource, FindOperator } from 'typeorm';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../cart/entities/cart.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { UnitEntity } from '../units/entities/units.entities';
import { AvailabilityService } from './availability.service';

const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNIT_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const BASE = new Date('2026-06-01T00:00:00.000Z');

interface Row { [key: string]: unknown; id?: string; unitId?: string }

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected instanceof FindOperator) {
      return expected.type === 'in' && (expected.value as unknown[]).includes(row[key]);
    }
    return row[key] === expected;
  });
}

function createHarness() {
  const rows = new Map<unknown, Row[]>([
    [UnitEntity, []],
    [ProductVariantEntity, []],
    [ProductEntity, []],
    [CategoryEntity, []],
    [CartEntity, []],
    [CartLineEntity, []],
    [CartLineItemEntity, []],
  ]);
  const blocks: Array<{ unitId: string; start: Date; end: Date }> = [];
  const sql: string[] = [];
  const dataSource = {
    getRepository: (entity: unknown) => ({
      findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        (rows.get(entity) ?? []).find((row) => matches(row, where)) ?? null),
      find: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        (rows.get(entity) ?? []).filter((row) => matches(row, where))),
    }),
    query: jest.fn(async (statement: string, params: unknown[] = []) => {
      sql.push(statement);
      if (/insert\s+into\s+unit_blocks/i.test(statement)) throw new Error('availability must not insert unit_blocks');
      const [unitId, start, end] = params as [string, string, string];
      const hit = blocks.some((block) =>
        block.unitId === unitId &&
        new Date(start).getTime() < block.end.getTime() &&
        block.start.getTime() < new Date(end).getTime());
      return hit ? [1] : [];
    }),
  };
  rows.get(CategoryEntity)?.push({ id: CATEGORY_ID, isActive: true });
  rows.get(ProductEntity)?.push({ id: PRODUCT_ID, categoryId: CATEGORY_ID, isActive: true });
  rows.get(ProductVariantEntity)?.push({ id: VARIANT_ID, productId: PRODUCT_ID, isActive: true });
  rows.get(UnitEntity)?.push({
    id: UNIT_ID,
    ownerUserId: OWNER_ID,
    ownershipType: 'PROVIDER_OWNED',
    variantId: VARIANT_ID,
    approvalStatus: 'APPROVED',
    operationalStatus: 'ACTIVE',
    shipmentStatus: 'RECEIVED',
  });
  return {
    service: new AvailabilityService(dataSource as unknown as DataSource),
    rows,
    blocks,
    sql,
  };
}

describe('AvailabilityService', () => {
  const period = {
    rentalStart: BASE.toISOString(),
    rentalEnd: new Date(BASE.getTime() + 25 * 60 * 60 * 1000).toISOString(),
  };

  it('accepts an eligible unit and rejects overlap, ownership, and ineligible units', async () => {
    const harness = createHarness();

    await expect(harness.service.check(CLIENT_ID, { ...period, unitIds: [UNIT_ID] })).resolves.toMatchObject({
      units: [{ unitId: UNIT_ID, available: true, code: null }],
    });
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);

    harness.blocks.push({ unitId: UNIT_ID, start: BASE, end: new Date(BASE.getTime() + 10 * 60 * 60 * 1000) });
    const blocked = await harness.service.check(CLIENT_ID, {
      rentalStart: new Date(BASE.getTime() + 5 * 60 * 60 * 1000).toISOString(),
      rentalEnd: new Date(BASE.getTime() + 15 * 60 * 60 * 1000).toISOString(),
      unitIds: [UNIT_ID],
    });
    expect(blocked.units[0]).toMatchObject({ available: false, code: 'UNIT_NOT_AVAILABLE' });

    const units = harness.rows.get(UnitEntity) ?? [];
    units[0].ownerUserId = CLIENT_ID;
    const owned = await harness.service.check(CLIENT_ID, { ...period, unitIds: [UNIT_ID] });
    expect(owned.units[0].code).toBe('OWNER_SELF_RENTAL');

    units[0].ownerUserId = OWNER_ID;
    units[0].shipmentStatus = 'PENDING_SHIPMENT';
    const ineligible = await harness.service.check(CLIENT_ID, { ...period, unitIds: [UNIT_ID] });
    expect(ineligible.units[0].code).toBe('UNIT_NOT_ELIGIBLE');

    const missing = await harness.service.check(CLIENT_ID, {
      ...period,
      unitIds: ['99999999-9999-4999-8999-999999999999'],
    });
    expect(missing.units[0].code).toBe('UNIT_NOT_FOUND');
  });

  it('checks the cart line period without creating a booking', async () => {
    const harness = createHarness();
    harness.rows.get(CartEntity)?.push({ id: 'cart-1', userId: CLIENT_ID, status: 'ACTIVE' });
    harness.rows.get(CartLineEntity)?.push({
      id: 'line-1',
      cartId: 'cart-1',
      rentalStart: BASE,
      rentalEnd: new Date(BASE.getTime() + 5 * 60 * 60 * 1000),
    });
    harness.rows.get(CartLineItemEntity)?.push({
      id: 'item-1',
      cartLineId: 'line-1',
      unitId: UNIT_ID,
    });

    const result = await harness.service.checkCart(CLIENT_ID);

    expect(result.units).toEqual([
      expect.objectContaining({ unitId: UNIT_ID, available: true, code: null }),
    ]);
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);
  });

  it('rejects a reversed rental period', async () => {
    const harness = createHarness();
    await expect(harness.service.check(CLIENT_ID, {
      rentalStart: period.rentalEnd,
      rentalEnd: period.rentalStart,
      unitIds: [UNIT_ID],
    })).rejects.toBeInstanceOf(BadRequestException);
  });
});
