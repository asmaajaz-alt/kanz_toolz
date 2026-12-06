import 'reflect-metadata';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { DataSource, FindOperator } from 'typeorm';
import { AvailabilityService } from '../../availability/services/availability.service';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../../cart/entities/cart.entities';
import { DeliveryZonesService } from '../../delivery/zones/services/delivery-zones.service';
import { InsurancePolicyEntity } from '../../insurance/entities/insurance.entities';
import { ProductEntity, ProductVariantEntity } from '../../products/entities/products.entities';
import { TechnicianFeeSettingEntity } from '../../technicians/entities/technicians.entities';
import { AddressEntity } from '../../users/entities/users.entities';
import { UnitEntity } from '../../units/entities/units.entities';
import { CheckoutQuoteEntity, QuoteItemEntity } from '../entities/orders.entities';
import { QuotesService } from './services/quotes.service';

const CLIENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const UNIT_ID = '44444444-4444-4444-8444-444444444444';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const ADDRESS_ID = '55555555-5555-4555-8555-555555555555';
const BASE = new Date('2026-06-01T00:00:00.000Z');

interface Row { [key: string]: unknown; id?: string }

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected instanceof FindOperator) {
      return expected.type === 'in' && (expected.value as unknown[]).includes(row[key]);
    }
    return row[key] === expected;
  });
}

function createHarness() {
  const rows = new Map<unknown, Row[]>();
  const repository = (entity: unknown) => {
    const table = rows.get(entity) ?? [];
    rows.set(entity, table);
    return {
      create: jest.fn((value: Row) => ({ ...value })),
      findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        table.find((row) => matches(row, where)) ?? null),
      find: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        table.filter((row) => matches(row, where))),
      save: jest.fn(async (value: Row) => {
        if (!value.id) value.id = `00000000-0000-4000-8000-${String(table.length + 1).padStart(12, '0')}`;
        const index = table.findIndex((row) => row.id === value.id);
        if (index >= 0) table[index] = value;
        else table.push(value);
        return value;
      }),
    };
  };
  const sql: string[] = [];
  const dataSource = {
    getRepository: jest.fn((entity: unknown) => repository(entity)),
    query: jest.fn(async (statement: string): Promise<unknown[]> => {
      sql.push(statement);
      if (/insert\s+into\s+unit_blocks/i.test(statement)) throw new Error('quote must not insert unit_blocks');
      return [];
    }),
    transaction: (work: (manager: unknown) => unknown): unknown => work(undefined),
  };
  const manager = { getRepository: repository, query: dataSource.query };
  dataSource.transaction = (work) => work(manager);
  const deliveryZones = {
    resolveAddress: jest.fn().mockResolvedValue({ id: 'zone-1', name: 'Damascus', deliveryFee: '50000.00' }),
  };
  rows.set(CategoryEntity, [{ id: CATEGORY_ID, isActive: true }]);
  rows.set(ProductEntity, [{ id: PRODUCT_ID, categoryId: CATEGORY_ID, isActive: true }]);
  rows.set(ProductVariantEntity, [{ id: VARIANT_ID, productId: PRODUCT_ID, isActive: true }]);
  rows.set(UnitEntity, [{
    id: UNIT_ID,
    ownerUserId: OWNER_ID,
    ownershipType: 'PROVIDER_OWNED',
    variantId: VARIANT_ID,
    rentalPrice: '100.00',
    approvalStatus: 'APPROVED',
    operationalStatus: 'ACTIVE',
    shipmentStatus: 'RECEIVED',
  }]);
  rows.set(InsurancePolicyEntity, [{ id: 'policy-1', variantId: VARIANT_ID, insuranceAmount: '25.00', isActive: true }]);
  rows.set(AddressEntity, [{ id: ADDRESS_ID, userId: CLIENT_ID, city: 'Damascus', area: 'Mazzeh' }]);
  rows.set(TechnicianFeeSettingEntity, []);
  rows.set(CartEntity, [{ id: 'cart-1', userId: CLIENT_ID, status: 'ACTIVE' }]);
  rows.set(CartLineEntity, [{
    id: 'line-1',
    cartId: 'cart-1',
    rentalStart: BASE,
    rentalEnd: new Date(BASE.getTime() + 25 * 60 * 60 * 1000),
    deliveryAddressId: ADDRESS_ID,
    technicianRequested: false,
    technicianStart: null,
    technicianEnd: null,
  }]);
  rows.set(CartLineItemEntity, [{
    id: 'item-1',
    cartLineId: 'line-1',
    unitId: UNIT_ID,
    variantId: VARIANT_ID,
    quantity: 1,
  }]);
  rows.set(CheckoutQuoteEntity, []);
  rows.set(QuoteItemEntity, []);
  const availability = new AvailabilityService(dataSource as unknown as DataSource);
  return {
    service: new QuotesService(
      dataSource as unknown as DataSource,
      availability,
      deliveryZones as unknown as DeliveryZonesService,
    ),
    dataSource,
    deliveryZones,
    manager,
    rows,
    sql,
  };
}

describe('QuotesService', () => {
  it('snapshots server-side rental, insurance, delivery, and commission without booking', async () => {
    const harness = createHarness();

    const quote = await harness.service.create(CLIENT_ID);
    expect(harness.dataSource.getRepository).not.toHaveBeenCalled();
    expect(harness.deliveryZones.resolveAddress).toHaveBeenCalledWith(
      'Damascus', 'Mazzeh', harness.manager,
    );

    expect(quote).toMatchObject({
      cartId: 'cart-1',
      status: 'PENDING',
      currency: 'SYP',
      expiresAt: expect.any(Date),
      rentalTotal: '200.00',
      insuranceTotal: '25.00',
      deliveryFee: '50000.00',
      totalAmount: '50225.00',
      technician: { requested: false, fee: '0.00' },
      items: [{
        unitId: UNIT_ID,
        rentalAmount: '200.00',
        insuranceAmount: '25.00',
        commissionRate: '15.00',
        platformCommission: '30.00',
        ownerAmount: '170.00',
      }],
    });
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);
    await expect(harness.service.get(OTHER_ID, quote.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness.service.get(CLIENT_ID, quote.id)).resolves.toMatchObject({ id: quote.id });
  });

  it('rejects an owned or ineligible unit before writing a quote', async () => {
    const harness = createHarness();
    const unit = harness.rows.get(UnitEntity)?.[0];
    if (!unit) throw new Error('missing unit');
    unit.ownerUserId = CLIENT_ID;

    await expect(harness.service.create(CLIENT_ID)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(harness.rows.get(CheckoutQuoteEntity)).toHaveLength(0);

    unit.ownerUserId = OWNER_ID;
    unit.approvalStatus = 'REJECTED';
    await expect(harness.service.create(CLIENT_ID)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(harness.rows.get(CheckoutQuoteEntity)).toHaveLength(0);
  });

  it('rejects a blocked unit without creating a booking', async () => {
    const harness = createHarness();
    harness.dataSource.query.mockImplementation(async (statement: string) => {
      harness.sql.push(statement);
      if (/insert\s+into\s+unit_blocks/i.test(statement)) throw new Error('quote must not insert unit_blocks');
      if (statement.includes('unit_blocks')) return [1];
      return [];
    });

    await expect(harness.service.create(CLIENT_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(harness.rows.get(CheckoutQuoteEntity)).toHaveLength(0);
    expect(harness.sql.some((statement) => /insert\s+into\s+unit_blocks/i.test(statement))).toBe(false);
  });
});
