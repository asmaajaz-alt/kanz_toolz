import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { DataSource, FindOperator } from 'typeorm';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../cart/entities/cart.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { UnitEntity } from '../units/entities/units.entities';
import { AvailabilityService } from './services/availability.service';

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
      const [ids, start, end] = params as [string | string[], string, string];
      const isBlocked = (unitId: string) => blocks.some((block) =>
        block.unitId === unitId &&
        new Date(start).getTime() < block.end.getTime() &&
        block.start.getTime() < new Date(end).getTime());
      if (!Array.isArray(ids)) return isBlocked(ids) ? [1] : [];
      return (rows.get(UnitEntity) ?? []).filter(({ id }) =>
        ids.some((idToFind) => idToFind.toLowerCase() === id),
      ).reverse().map((unit) => {
        const variant = rows.get(ProductVariantEntity)?.find(({ id, isActive }) => id === unit.variantId && isActive);
        const product = rows.get(ProductEntity)?.find(({ id, isActive }) => id === variant?.productId && isActive);
        const category = rows.get(CategoryEntity)?.find(({ id, isActive }) => id === product?.categoryId && isActive);
        return {
          unitId: unit.id, ownerUserId: unit.ownerUserId, blocked: isBlocked(unit.id!),
          eligible: Boolean(category) && ['PROVIDER_OWNED', 'COMPANY_OWNED'].includes(String(unit.ownershipType)) &&
            unit.approvalStatus === 'APPROVED' && unit.operationalStatus === 'ACTIVE' && unit.shipmentStatus === 'RECEIVED',
        };
      });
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

  it('uses one SQL statement for shared and mixed catalog references, preserving input order and deduplication', async () => {
    const harness = createHarness();
    const shared = 'abcdef00-0000-4000-8000-000000000001';
    const mixed = 'abcdef00-0000-4000-8000-000000000002';
    const missing = 'abcdef00-0000-4000-8000-000000000003';
    const units = harness.rows.get(UnitEntity)!;
    units.push({ ...units[0], id: shared }, { ...units[0], id: mixed, variantId: 'mixed-variant' });
    harness.rows.get(ProductVariantEntity)?.push({ id: 'mixed-variant', productId: 'mixed-product', isActive: true });
    harness.rows.get(ProductEntity)?.push({ id: 'mixed-product', categoryId: 'mixed-category', isActive: true });
    const inactiveCategory = { id: 'mixed-category', isActive: false };
    harness.rows.get(CategoryEntity)?.push(inactiveCategory);
    const input = { ...period, unitIds: [shared.toUpperCase(), mixed, missing, UNIT_ID, mixed] };
    const results = await harness.service.check(CLIENT_ID, input);
    expect(results.units).toEqual([
      { unitId: shared.toUpperCase(), available: true, code: null },
      { unitId: mixed, available: false, code: 'UNIT_NOT_ELIGIBLE' },
      { unitId: missing, available: false, code: 'UNIT_NOT_FOUND' },
      { unitId: UNIT_ID, available: true, code: null },
    ]);
    expect(harness.sql).toHaveLength(1);
    expect(harness.sql[0]).toContain("'[)'");
    inactiveCategory.isActive = true;
    await expect(harness.service.check(CLIENT_ID, input)).resolves.toMatchObject({
      units: expect.arrayContaining([{ unitId: mixed, available: true, code: null }]),
    });
  });

  it('uses half-open ranges at both boundaries without sharing state across concurrent checks', async () => {
    const harness = createHarness();
    const fixtureEnd = new Date(BASE.getTime() + 3600000);
    harness.blocks.push({ unitId: UNIT_ID, start: BASE, end: fixtureEnd });
    const check = (start: Date, end: Date) => harness.service.check(CLIENT_ID, {
      unitIds: [UNIT_ID], rentalStart: start.toISOString(), rentalEnd: end.toISOString(),
    });
    const [before, after, overlapping] = await Promise.all([
      check(new Date(BASE.getTime() - 3600000), BASE),
      check(fixtureEnd, new Date(fixtureEnd.getTime() + 3600000)),
      check(BASE, fixtureEnd),
    ]);
    expect([before, after, overlapping].map(({ units }) => units[0].code)).toEqual([null, null, 'UNIT_NOT_AVAILABLE']);
    expect(harness.sql).toHaveLength(3);
  });

  it('returns an empty result without reading the database when called directly with no unit IDs', async () => {
    const harness = createHarness();
    await expect(harness.service.check(CLIENT_ID, { ...period, unitIds: [] })).resolves.toMatchObject({ units: [] });
    expect(harness.sql).toHaveLength(0);
  });
});
