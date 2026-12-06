import 'reflect-metadata';
import {
  BadRequestException,
  HttpException,
  ParseUUIDPipe,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { FindOperator } from 'typeorm';
import { ROLES_KEY } from '../auth/auth.decorators';
import { RolesGuard } from '../auth/auth.guards';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { InsurancePolicyEntity } from '../insurance/entities/insurance.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { TechnicianFeeSettingEntity } from '../technicians/entities/technicians.entities';
import { UnitEntity } from '../units/entities/units.entities';
import { AddressEntity } from '../users/entities/users.entities';
import { billableDays, estimatedRentalTotal } from './cart.pricing';
import { CartController } from './controllers/cart.controller';
import { CartService } from './services/cart.service';
import { AddCartItemDto } from './dto/cart.dto';
import { CartEntity, CartLineEntity, CartLineItemEntity } from './entities/cart.entities';
import { PackageEntity, PackageItemEntity } from '../packages/entities/packages.entities';

const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNIT_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const ADDRESS_ID = '55555555-5555-4555-8555-555555555555';
const BASE = new Date('2026-06-01T00:00:00.000Z');

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

interface Row {
  id?: string;
  userId?: string;
  status?: string;
  ownerUserId?: string | null;
  ownershipType?: string;
  variantId?: string;
  productId?: string;
  categoryId?: string;
  isActive?: boolean;
  title?: string;
  rentalPrice?: string;
  approvalStatus?: string;
  conditionGrade?: string | null;
  operationalStatus?: string;
  shipmentStatus?: string;
  fullName?: string;
  businessName?: string | null;
  insuranceAmount?: string;
  cartId?: string;
  cartLineId?: string;
  unitId?: string;
  packageId?: string | null;
  packageType?: string;
  createdBy?: string | null;
  name?: string;
  notes?: string | null;
  lineName?: string | null;
  quantity?: number;
  rentalStart?: Date | null;
  rentalEnd?: Date | null;
  deliveryAddressId?: string | null;
  technicianRequested?: boolean;
  technicianStart?: Date | null;
  technicianEnd?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
  city?: string;
  area?: string;
  fee?: string;
}

function hoursAfter(start: Date, hours: number): Date {
  return new Date(start.getTime() + hours * 60 * 60 * 1000);
}

function period(start: Date, hours: number) {
  return {
    rentalStart: start.toISOString(),
    rentalEnd: hoursAfter(start, hours).toISOString(),
  };
}

function rangesOverlap(start: Date, end: Date, otherStart: Date, otherEnd: Date): boolean {
  return start.getTime() < otherEnd.getTime() && otherStart.getTime() < end.getTime();
}

function field(row: Row, key: string): unknown {
  return (row as Record<string, unknown>)[key];
}

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected instanceof FindOperator) {
      return expected.type === 'in' && (expected.value as unknown[]).includes(field(row, key));
    }
    return field(row, key) === expected;
  });
}

function repository(rows: Row[], name: string, operations: string[]) {
  return {
    create: jest.fn((value: Row) => ({ ...value })),
    findOne: jest.fn(async ({
      where,
      lock,
    }: {
      where: Record<string, unknown>;
      lock?: { mode: string };
    }) => {
      operations.push(`findOne:${name}:${lock?.mode ?? 'none'}`);
      return rows.find((row) => matches(row, where)) ?? null;
    }),
    find: jest.fn(async (options?: { where?: Record<string, unknown>; order?: Record<string, 'ASC' | 'DESC'> }) => {
      let result = rows.filter((row) => !options?.where || matches(row, options.where));
      const order = Object.entries(options?.order ?? {});
      if (order.length) {
        result = [...result].sort((left, right) => {
          for (const [key, direction] of order) {
            const leftValue = field(left, key);
            const rightValue = field(right, key);
            if (leftValue === rightValue) continue;
            const compared = leftValue instanceof Date && rightValue instanceof Date
              ? leftValue.getTime() - rightValue.getTime()
              : String(leftValue) > String(rightValue) ? 1 : -1;
            return direction === 'DESC' ? -compared : compared;
          }
          return 0;
        });
      }
      return result;
    }),
    save: jest.fn(async (value: Row) => {
      if (!value.id) value.id = `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`;
      const index = rows.findIndex((row) => row.id === value.id);
      if (index >= 0) rows[index] = value;
      else rows.push(value);
      return value;
    }),
    delete: jest.fn(async (where: Record<string, unknown>) => {
      const remaining = rows.filter((row) => !matches(row, where));
      rows.splice(0, rows.length, ...remaining);
      return { affected: 1 };
    }),
  };
}

function createHarness() {
  let sequence = 10;
  const carts: Row[] = [];
  const lines: Row[] = [];
  const items: Row[] = [];
  const units: Row[] = [];
  const variants: Row[] = [];
  const products: Row[] = [];
  const categories: Row[] = [];
  const policies: Row[] = [];
  const addresses: Row[] = [];
  const fees: Row[] = [];
  const packages: Row[] = [];
  const packageItems: Row[] = [];
  const blocks: Array<{ unitId: string; start: Date; end: Date }> = [];
  const sql: string[] = [];
  const operations: string[] = [];
  const repos = new Map<unknown, ReturnType<typeof repository>>([
    [CartEntity, repository(carts, 'CartEntity', operations)],
    [CartLineEntity, repository(lines, 'CartLineEntity', operations)],
    [CartLineItemEntity, repository(items, 'CartLineItemEntity', operations)],
    [PackageEntity, repository(packages, 'PackageEntity', operations)],
    [PackageItemEntity, repository(packageItems, 'PackageItemEntity', operations)],
    [UnitEntity, repository(units, 'UnitEntity', operations)],
    [ProductVariantEntity, repository(variants, 'ProductVariantEntity', operations)],
    [ProductEntity, repository(products, 'ProductEntity', operations)],
    [CategoryEntity, repository(categories, 'CategoryEntity', operations)],
    [InsurancePolicyEntity, repository(policies, 'InsurancePolicyEntity', operations)],
    [AddressEntity, repository(addresses, 'AddressEntity', operations)],
    [TechnicianFeeSettingEntity, repository(fees, 'TechnicianFeeSettingEntity', operations)],
  ]);
  const manager = {
    getRepository: (entity: unknown) => {
      const repo = repos.get(entity);
      if (!repo) throw new Error(`Unexpected repository ${String(entity)}`);
      return repo;
    },
    query: jest.fn(async (statement: string, params: unknown[] = []) => {
      sql.push(statement);
      if (/insert\s+into\s+carts/i.test(statement)) {
        const [userId, createdAt] = params as [string, Date];
        if (!carts.some((cart) => cart.userId === userId && cart.status === 'ACTIVE')) {
          sequence += 1;
          carts.push({
            id: `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
            userId,
            status: 'ACTIVE',
            createdAt,
            updatedAt: createdAt,
          });
        }
        return [];
      }
      if (/insert\s+into\s+unit_blocks/i.test(statement)) {
        throw new Error('cart must not insert unit_blocks');
      }
      if (statement.includes('unit_blocks')) {
        const [unitId, start, end] = params as [string, string, string];
        const hit = blocks.some((block) =>
          block.unitId === unitId &&
          rangesOverlap(new Date(start), new Date(end), block.start, block.end));
        return hit ? [1] : [];
      }
      if (statement.includes('cart_line_items')) {
        const [cartId, unitId, excludeId, start, end] = params as [string, string, string | null, string, string];
        const hit = items.some((item) => {
          if (item.unitId !== unitId || item.id === excludeId) return false;
          const line = lines.find((entry) => entry.id === item.cartLineId && entry.cartId === cartId);
          if (!line?.rentalStart || !line.rentalEnd) return false;
          return rangesOverlap(new Date(start), new Date(end), new Date(line.rentalStart), new Date(line.rentalEnd));
        });
        return hit ? [1] : [];
      }
      return [];
    }),
  };
  const dataSource = {
    transaction: jest.fn((work: (current: typeof manager) => unknown) => {
      operations.push('transaction');
      return work(manager);
    }),
  };
  const deliveryZones = {
    resolveAddress: jest.fn().mockRejectedValue(
      new UnprocessableEntityException('DELIVERY_ZONE_UNAVAILABLE'),
    ),
  };
  repos.forEach((repo) => {
    const originalSave = repo.save;
    repo.save = jest.fn(async (value: Row) => {
      if (!value.id) {
        sequence += 1;
        value.id = `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
      }
      return originalSave(value);
    });
  });
  return {
    service: new CartService(dataSource as never, deliveryZones as never),
    deliveryZones,
    carts,
    lines,
    items,
    units,
    variants,
    products,
    categories,
    policies,
    addresses,
    fees,
    packages,
    packageItems,
    blocks,
    sql,
    operations,
  };
}

function seedEligible(harness: ReturnType<typeof createHarness>, overrides: Row = {}) {
  harness.categories.push({ id: CATEGORY_ID, isActive: true });
  harness.products.push({ id: PRODUCT_ID, categoryId: CATEGORY_ID, isActive: true });
  harness.variants.push({ id: VARIANT_ID, productId: PRODUCT_ID, isActive: true });
  harness.units.push({
    id: UNIT_ID,
    ownerUserId: OWNER_ID,
    ownershipType: 'PROVIDER_OWNED',
    variantId: VARIANT_ID,
    title: 'Hammer drill',
    rentalPrice: '100.00',
    approvalStatus: 'APPROVED',
    conditionGrade: 'GOOD',
    operationalStatus: 'ACTIVE',
    shipmentStatus: 'RECEIVED',
    ...overrides,
  });
}

async function errorCode(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (error instanceof HttpException) {
      const body = error.getResponse();
      if (typeof body === 'object' && body && 'code' in body) {
        return String((body as { code: unknown }).code);
      }
    }
    throw error;
  }
  throw new Error('expected an exception');
}

describe('cart pricing', () => {
  const cases: Array<[number, number, string]> = [
    [5, 1, '100.00'],
    [24, 1, '100.00'],
    [25, 2, '200.00'],
    [48, 2, '200.00'],
    [50, 3, '300.00'],
  ];

  it.each(cases)('bills %i hours as the ceiling of elapsed days', (hours, days, total) => {
    const start = BASE;
    const end = hoursAfter(start, hours);
    expect(billableDays(start, end)).toBe(days);
    expect(estimatedRentalTotal('100.00', billableDays(start, end))).toBe(total);
  });
});

describe('CartService', () => {
  it('creates one active cart when concurrent requests race to create the first cart', async () => {
    const harness = createHarness();

    const [first, second] = await Promise.all([
      harness.service.get(CLIENT_ID),
      harness.service.get(CLIENT_ID),
    ]);

    expect(first.id).toBe(second.id);
    expect(harness.carts.filter((cart) =>
      cart.userId === CLIENT_ID && cart.status === 'ACTIVE',
    )).toHaveLength(1);
    expect(harness.sql.filter((statement) =>
      /insert\s+into\s+carts/i.test(statement),
    )).toHaveLength(2);
    expect(harness.sql.every((statement) =>
      !/insert\s+into\s+carts/i.test(statement) ||
      /ON\s+CONFLICT\s*\(user_id\)\s+WHERE\s+status\s*=\s*'ACTIVE'\s+DO\s+NOTHING/i.test(statement),
    )).toBe(true);
  });

  it('creates and returns an empty active cart', async () => {
    const harness = createHarness();

    const cart = await harness.service.get(CLIENT_ID);

    expect(cart.status).toBe('ACTIVE');
    expect(cart.items).toEqual([]);
    expect(cart.technician.requested).toBe(false);
    expect(harness.carts).toHaveLength(1);
    expect(harness.carts[0].userId).toBe(CLIENT_ID);
    expect(await harness.service.get(CLIENT_ID)).toMatchObject({ id: cart.id });
    expect(harness.carts).toHaveLength(1);
  });

  it('adds an eligible unit without booking it', async () => {
    const harness = createHarness();
    seedEligible(harness);
    harness.policies.push({
      id: 'policy-1',
      variantId: VARIANT_ID,
      insuranceAmount: '25.00',
      isActive: true,
    });

    const cart = await harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 25),
    });

    expect(cart.items).toEqual([
      expect.objectContaining({
        quantity: 1,
        billableDays: 2,
        estimatedRentalTotal: '200.00',
        insuranceAmount: '25.00',
        deliveryZone: null,
        unit: expect.objectContaining({
          id: UNIT_ID,
          variantId: VARIANT_ID,
          conditionGrade: 'GOOD',
          dailyRentalPrice: '100.00',
        }),
      }),
    ]);
    expect(cart.items[0].unit).not.toHaveProperty('ownershipType');
    expect(cart.items[0].unit).not.toHaveProperty('ownerUserId');
    expect(harness.items[0]).toMatchObject({ unitId: UNIT_ID, variantId: VARIANT_ID, quantity: 1 });
    expect(harness.blocks).toHaveLength(0);
    expect(harness.sql.some((statement) => statement.includes('unit_blocks'))).toBe(true);
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);
  });

  it('adds an eligible company-owned unit without exposing ownership details or booking it', async () => {
    const harness = createHarness();
    seedEligible(harness, {
      ownershipType: 'COMPANY_OWNED',
      ownerUserId: null,
    });

    const cart = await harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    });

    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].unit).toMatchObject({
      id: UNIT_ID,
      variantId: VARIANT_ID,
      dailyRentalPrice: '100.00',
    });
    expect(cart.items[0].unit).not.toHaveProperty('ownershipType');
    expect(cart.items[0].unit).not.toHaveProperty('ownerUserId');
    expect(harness.blocks).toHaveLength(0);
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);
  });

  it.each([
    ['unapproved', { approvalStatus: 'PENDING_REVIEW' }],
    ['inactive', { operationalStatus: 'MAINTENANCE' }],
    ['unreceived', { shipmentStatus: 'PENDING_SHIPMENT' }],
  ])('rejects an %s unit', async (_label, overrides) => {
    const harness = createHarness();
    seedEligible(harness, overrides);

    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    }))).resolves.toBe('UNIT_NOT_ELIGIBLE');
    expect(harness.items).toHaveLength(0);
  });

  it('locks the active cart first for every cart mutation', async () => {
    const harness = createHarness();
    seedEligible(harness);
    const expectCartFirstLock = () => {
      expect(harness.operations.slice(0, 2)).toEqual([
        'transaction',
        'findOne:CartEntity:pessimistic_write',
      ]);
    };

    const added = harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    });
    expectCartFirstLock();
    const cart = await added;
    harness.operations.length = 0;
    const itemId = cart.items[0].id;

    const updated = harness.service.updateItem(CLIENT_ID, itemId, {
      rentalEnd: hoursAfter(BASE, 24).toISOString(),
    });
    expectCartFirstLock();
    await updated;
    harness.operations.length = 0;

    const technician = harness.service.updateTechnician(CLIENT_ID, {
      technicianRequested: true,
      technicianStart: BASE.toISOString(),
      technicianEnd: hoursAfter(BASE, 2).toISOString(),
    });
    expectCartFirstLock();
    await technician;
    harness.operations.length = 0;

    const removed = harness.service.removeItem(CLIENT_ID, itemId);
    expectCartFirstLock();
    await removed;
  });

  it('rejects an inactive catalog variant', async () => {
    const harness = createHarness();
    seedEligible(harness);
    harness.variants[0].isActive = false;

    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    }))).resolves.toBe('UNIT_NOT_ELIGIBLE');
  });

  it('rejects self-rental', async () => {
    const harness = createHarness();
    seedEligible(harness, { ownerUserId: CLIENT_ID });

    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    }))).resolves.toBe('OWNER_SELF_RENTAL');
  });

  it('rejects a missing unit and an invalid rental period', async () => {
    const harness = createHarness();
    seedEligible(harness);

    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: '99999999-9999-4999-8999-999999999999',
      ...period(BASE, 5),
    }))).resolves.toBe('UNIT_NOT_FOUND');
    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      rentalStart: BASE.toISOString(),
      rentalEnd: BASE.toISOString(),
    }))).resolves.toBe('INVALID_RENTAL_PERIOD');
    expect(harness.items).toHaveLength(0);
  });

  it('rejects an overlapping booking and an overlapping cart line, and allows a later period', async () => {
    const harness = createHarness();
    seedEligible(harness);
    harness.blocks.push({ unitId: UNIT_ID, start: BASE, end: hoursAfter(BASE, 10) });

    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(hoursAfter(BASE, 5), 10),
    }))).resolves.toBe('UNIT_NOT_AVAILABLE');
    expect(harness.blocks).toHaveLength(1);
    expect(harness.items).toHaveLength(0);

    harness.blocks.splice(0, harness.blocks.length);
    const first = await harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 10),
    });
    await expect(errorCode(() => harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(hoursAfter(BASE, 5), 10),
    }))).resolves.toBe('UNIT_NOT_AVAILABLE');
    expect(first.items).toHaveLength(1);

    const both = await harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(hoursAfter(BASE, 10), 24),
    });
    expect(both.items.map((item) => item.billableDays)).toEqual([1, 1]);
    expect(harness.blocks).toHaveLength(0);
  });

  it('updates and removes only the caller cart item', async () => {
    const harness = createHarness();
    seedEligible(harness);
    harness.addresses.push({
      id: ADDRESS_ID,
      userId: CLIENT_ID,
      city: 'Damascus',
      area: 'Mazzeh',
    });
    harness.deliveryZones.resolveAddress.mockResolvedValue({
      id: 'zone-1',
      name: 'Damascus',
      deliveryFee: '50000.00',
    });
    const created = await harness.service.addItem(CLIENT_ID, {
      unitId: UNIT_ID,
      ...period(BASE, 5),
    });
    const itemId = created.items[0].id;

    const updated = await harness.service.updateItem(CLIENT_ID, itemId, {
      ...period(BASE, 50),
      deliveryAddressId: ADDRESS_ID,
    });

    expect(updated.items[0]).toMatchObject({
      billableDays: 3,
      estimatedRentalTotal: '300.00',
      deliveryAddressId: ADDRESS_ID,
      deliveryZone: { id: 'zone-1', name: 'Damascus', fee: '50000.00' },
    });
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);

    harness.units[0].approvalStatus = 'REJECTED';
    await expect(errorCode(() => harness.service.updateItem(CLIENT_ID, itemId, {
      rentalEnd: hoursAfter(BASE, 48).toISOString(),
    }))).resolves.toBe('UNIT_NOT_ELIGIBLE');
    expect(harness.lines[0].rentalEnd).toEqual(hoursAfter(BASE, 50));

    harness.carts.push({
      id: 'other-cart',
      userId: OTHER_ID,
      status: 'ACTIVE',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    harness.lines.push({
      id: 'other-line',
      cartId: 'other-cart',
      rentalStart: BASE,
      rentalEnd: hoursAfter(BASE, 5),
      technicianRequested: false,
      createdAt: new Date(),
    });
    harness.items.push({
      id: 'other-item',
      cartLineId: 'other-line',
      unitId: UNIT_ID,
      variantId: VARIANT_ID,
      quantity: 1,
      createdAt: new Date(),
    });
    await expect(errorCode(() => harness.service.updateItem(CLIENT_ID, 'other-item', {
      rentalEnd: hoursAfter(BASE, 6).toISOString(),
    }))).resolves.toBe('CART_ITEM_NOT_FOUND');
    await expect(errorCode(() => harness.service.removeItem(
      CLIENT_ID,
      '99999999-9999-4999-8999-999999999999',
    ))).resolves.toBe('CART_ITEM_NOT_FOUND');

    await expect(harness.service.removeItem(CLIENT_ID, itemId)).resolves.toEqual({ deleted: true });
    const remaining = await harness.service.get(CLIENT_ID);
    expect(remaining.items).toEqual([]);
    expect(remaining.items.some((item) => item.id === 'other-item')).toBe(false);
  });

  it('shows the active technician fee and leaves an unmapped address without a fee', async () => {
    const harness = createHarness();
    seedEligible(harness);
    harness.fees.push({ id: 'fee-1', fee: '15000.00', isActive: true });
    await expect(errorCode(() => harness.service.updateTechnician(CLIENT_ID, {
      technicianRequested: true,
      technicianStart: BASE.toISOString(),
      technicianEnd: hoursAfter(BASE, 2).toISOString(),
    }))).resolves.toBe('TECHNICIAN_REQUIRES_ITEM');

    await harness.service.addItem(CLIENT_ID, { unitId: UNIT_ID, ...period(BASE, 24) });
    const cart = await harness.service.updateTechnician(CLIENT_ID, {
      technicianRequested: true,
      technicianStart: BASE.toISOString(),
      technicianEnd: hoursAfter(BASE, 2).toISOString(),
    });

    expect(cart.technician).toMatchObject({
      requested: true,
      fee: '15000.00',
    });
    expect(cart.items[0].billableDays).toBe(1);
    expect(cart.items[0].estimatedRentalTotal).toBe('100.00');
    expect(harness.lines.filter((line) => line.technicianRequested)).toHaveLength(1);
  });

  it('adds a package as one line of selected units without booking them', async () => {
    const harness = createHarness();
    seedEligible(harness);
    const secondUnitId = '66666666-6666-4666-8666-666666666666';
    harness.units.push({
      ...harness.units[0],
      id: secondUnitId,
      rentalPrice: '50.00',
    });
    harness.packages.push({
      id: '77777777-7777-4777-8777-777777777777',
      name: 'Drill kit',
      packageType: 'CURATED',
      isActive: true,
      createdBy: OTHER_ID,
    });
    harness.packageItems.push({
      id: '88888888-8888-4888-8888-888888888888',
      packageId: '77777777-7777-4777-8777-777777777777',
      variantId: VARIANT_ID,
      quantity: 2,
    });

    const pending = harness.service.addPackage(CLIENT_ID, {
      packageId: '77777777-7777-4777-8777-777777777777',
      ...period(BASE, 25),
      units: [
        { packageItemId: '88888888-8888-4888-8888-888888888888', unitId: UNIT_ID },
        { packageItemId: '88888888-8888-4888-8888-888888888888', unitId: secondUnitId },
      ],
    });
    expect(harness.operations.slice(0, 2)).toEqual([
      'transaction',
      'findOne:CartEntity:pessimistic_write',
    ]);
    const cart = await pending;

    expect(cart.lines).toEqual([
      expect.objectContaining({
        package: { id: '77777777-7777-4777-8777-777777777777', name: 'Drill kit', packageType: 'CURATED' },
        estimatedRentalTotal: '300.00',
      }),
    ]);
    expect(cart.items).toHaveLength(2);
    expect(cart.items.every((item) => item.quantity === 1 && item.package?.id === cart.lines[0].package?.id)).toBe(true);
    expect(harness.lines[0]).toMatchObject({
      packageId: '77777777-7777-4777-8777-777777777777',
      lineName: 'Drill kit',
    });
    expect(harness.items.every((item) => item.quantity === 1)).toBe(true);
    expect(harness.blocks).toHaveLength(0);
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);

    await expect(errorCode(() => harness.service.addPackage(CLIENT_ID, {
      packageId: '77777777-7777-4777-8777-777777777777',
      ...period(hoursAfter(BASE, 48), 5),
      units: [{ packageItemId: '88888888-8888-4888-8888-888888888888', unitId: UNIT_ID }],
    }))).resolves.toBe('PACKAGE_SELECTION_INVALID');
    harness.variants.push({
      id: '33333333-3333-4333-8333-333333333334',
      productId: PRODUCT_ID,
      isActive: true,
    });
    harness.units.push({
      ...harness.units[0],
      id: '99999999-9999-4999-8999-999999999991',
      variantId: '33333333-3333-4333-8333-333333333334',
    });
    await expect(errorCode(() => harness.service.addPackage(CLIENT_ID, {
      packageId: '77777777-7777-4777-8777-777777777777',
      ...period(hoursAfter(BASE, 48), 5),
      units: [
        { packageItemId: '88888888-8888-4888-8888-888888888888', unitId: '99999999-9999-4999-8999-999999999991' },
        { packageItemId: '88888888-8888-4888-8888-888888888888', unitId: secondUnitId },
      ],
    }))).resolves.toBe('PACKAGE_UNIT_VARIANT_MISMATCH');

    const removed = await harness.service.removeItem(CLIENT_ID, cart.items[0].id);
    expect(removed).toEqual({ deleted: true });
    const remaining = await harness.service.get(CLIENT_ID);
    expect(remaining.items).toHaveLength(1);
    expect(remaining.lines).toHaveLength(1);
  });

  it('rejects client prices and quantities before they reach the service', async () => {
    await expect(pipe.transform({
      unitId: UNIT_ID,
      rentalStart: BASE.toISOString(),
      rentalEnd: hoursAfter(BASE, 5).toISOString(),
      quantity: 3,
      rentalPrice: 1,
    }, { type: 'body', metatype: AddCartItemDto })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('CartController', () => {
  it('restricts the cart to clients and validates item ids', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);
    const context = {
      getHandler: () => CartController.prototype.get,
      getClass: () => CartController,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: CLIENT_ID, roles: ['CLIENT'], permissions: [] } }),
      }),
    };

    expect(reflector.get(ROLES_KEY, CartController)).toEqual(['CLIENT']);
    expect(guard.canActivate(context as never)).toBe(true);
    expect(() => guard.canActivate({
      ...context,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: OTHER_ID, roles: ['ADMIN'], permissions: [] } }),
      }),
    } as never)).toThrow();

    for (const method of ['updateItem', 'removeItem'] as const) {
      const metadata = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        CartController,
        method,
      ) as Record<string, { data?: string; pipes?: unknown[] }>;
      const parameter = Object.values(metadata).find((entry) => entry.data === 'itemId');
      expect(parameter?.pipes).toEqual([ParseUUIDPipe]);
    }
  });
});
