import { ConflictException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FindOperator } from 'typeorm';
import { ROLES_KEY } from '../auth/auth.decorators';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { AdminPackagesController, CustomPackagesController, PackagesController } from './controllers/packages.controller';
import { PackagesService } from './services/packages.service';
import { PackageEntity, PackageItemEntity } from './entities/packages.entities';

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CLIENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

interface Row {
  id?: string;
  packageId?: string;
  variantId?: string;
  productId?: string;
  categoryId?: string;
  isActive?: boolean;
  packageType?: string;
  createdBy?: string | null;
  name?: string;
  quantity?: number;
  notes?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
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

function repository(rows: Row[]) {
  return {
    create: jest.fn((value: Row) => ({ ...value })),
    findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.find((row) => matches(row, where)) ?? null),
    find: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      rows.filter((row) => matches(row, where))),
    save: jest.fn(async (value: Row) => {
      if (!value.id) value.id = `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`;
      const index = rows.findIndex((row) => row.id === value.id);
      if (index >= 0) rows[index] = value;
      else rows.push(value);
      return value;
    }),
    delete: jest.fn(async (where: Record<string, unknown>) => {
      const remaining = rows.filter((row) => !matches(row, where));
      const affected = rows.length - remaining.length;
      rows.splice(0, rows.length, ...remaining);
      return { affected };
    }),
    createQueryBuilder: jest.fn(() => ({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => rows),
    })),
  };
}

function createService() {
  const packages: Row[] = [];
  const packageItems: Row[] = [];
  const variants: Row[] = [{ id: VARIANT_ID, productId: PRODUCT_ID, isActive: true }];
  const products: Row[] = [{ id: PRODUCT_ID, categoryId: CATEGORY_ID, isActive: true }];
  const categories: Row[] = [{ id: CATEGORY_ID, isActive: true }];
  const repos = new Map<unknown, ReturnType<typeof repository>>([
    [PackageEntity, repository(packages)],
    [PackageItemEntity, repository(packageItems)],
    [ProductVariantEntity, repository(variants)],
    [ProductEntity, repository(products)],
    [CategoryEntity, repository(categories)],
  ]);
  const manager = {
    getRepository: (entity: unknown) => {
      const repo = repos.get(entity);
      if (!repo) throw new Error(`Unexpected repository ${String(entity)}`);
      return repo;
    },
  };
  const dataSource = {
    transaction: jest.fn((work: (current: typeof manager) => unknown) => work(manager)),
  };
  return {
    service: new PackagesService(
      dataSource as never,
      repos.get(PackageEntity) as never,
      repos.get(PackageItemEntity) as never,
      repos.get(ProductVariantEntity) as never,
      repos.get(ProductEntity) as never,
      repos.get(CategoryEntity) as never,
    ),
    packages,
    packageItems,
    variants,
  };
}

describe('PackagesService', () => {
  it('creates a curated package and manages its items', async () => {
    const harness = createService();

    const created = await harness.service.createCurated(ADMIN_ID, {
      name: ' Drill kit ',
      items: [{ variantId: VARIANT_ID, quantity: 2, notes: ' spare ' }],
    });

    expect(created).toMatchObject({
      name: 'Drill kit',
      packageType: 'CURATED',
      createdBy: ADMIN_ID,
      isActive: true,
      items: [{ variantId: VARIANT_ID, quantity: 2, notes: 'spare' }],
    });
    expect(harness.packageItems).toHaveLength(1);
  });

  it('rejects a duplicate variant and an inactive variant', async () => {
    const harness = createService();
    const created = await harness.service.createCurated(ADMIN_ID, {
      name: 'Kit',
      items: [{ variantId: VARIANT_ID, quantity: 1 }],
    });

    await expect(harness.service.addCuratedItem(created.id, {
      variantId: VARIANT_ID,
      quantity: 1,
    })).rejects.toBeInstanceOf(ConflictException);
    harness.variants[0].isActive = false;
    await expect(harness.service.addCuratedItem(created.id, {
      variantId: VARIANT_ID,
      quantity: 1,
    })).rejects.toBeInstanceOf(NotFoundException);

    const updated = await harness.service.updateCuratedItem(created.id, created.items[0].id, { quantity: 3 });
    expect(updated.quantity).toBe(3);
    await expect(harness.service.removeCuratedItem(created.id, created.items[0].id)).resolves.toEqual({ deleted: true });
    expect(harness.packageItems).toHaveLength(0);
  });

  it('keeps a custom package visible only to its owner', async () => {
    const harness = createService();
    const created = await harness.service.createCustom(CLIENT_ID, { name: 'My kit' });

    expect(created.packageType).toBe('CUSTOM');
    await expect(harness.service.getCustom(OTHER_ID, created.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness.service.getCurated(created.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness.service.updateCustom(CLIENT_ID, created.id, { isActive: false }))
      .resolves.toMatchObject({ isActive: false, createdBy: CLIENT_ID });
  });
});

describe('Package controllers', () => {
  it('separates public, admin, and client package access', () => {
    const reflector = new Reflector();

    expect(reflector.get(ROLES_KEY, AdminPackagesController)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    expect(reflector.get(ROLES_KEY, CustomPackagesController)).toEqual(['CLIENT']);
    expect(reflector.get(ROLES_KEY, PackagesController)).toBeUndefined();
  });
});
