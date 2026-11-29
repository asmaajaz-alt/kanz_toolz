import 'reflect-metadata';
import { ForbiddenException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { validate } from 'class-validator';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY, ROLES_KEY } from '../auth/auth.decorators';
import { RolesGuard } from '../auth/auth.guards';
import { ProductsService } from '../products/products.service';
import {
  AdminCategoriesController,
  AdminCategoryRequestsController,
  CategoriesController,
} from './categories.controller';
import { AdminAccountsController } from '../admin/admin-accounts.controller';
import { CategoriesService } from './categories.service';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';

const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CATEGORY_ID = '44444444-4444-4444-8444-444444444444';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';

function queryBuilder(rows: unknown[]) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  };
}

describe('Admin category management', () => {
  const product = {
    id: PRODUCT_ID,
    categoryId: CATEGORY_ID,
    name: 'Drill',
    isActive: true,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
  };
  const variant = {
    id: VARIANT_ID,
    productId: PRODUCT_ID,
    name: '18V',
    isActive: true,
  };

  function createService() {
    const active = {
      id: CATEGORY_ID,
      parentId: null,
      name: 'Drills',
      slug: 'drills',
      description: null as string | null,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const inactive = {
      ...active,
      id: OTHER_CATEGORY_ID,
      name: 'Saws',
      slug: 'saws',
      isActive: false,
    };
    const builder = queryBuilder([active, inactive]);
    const categories = {
      createQueryBuilder: jest.fn().mockReturnValue(builder),
      create: jest.fn((value: typeof active) => value),
      save: jest.fn(async (value: typeof active) => value),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const service = new CategoriesService(categories as never, {} as never, {} as never);
    return { service, categories, builder, active, inactive };
  }

  it('lists active and inactive categories for an admin', async () => {
    const { service, builder, active, inactive } = createService();

    const page = await service.listAllCategories({ pageSize: 25 });

    expect(builder.where).not.toHaveBeenCalled();
    expect(page.items).toEqual([active, inactive]);
    expect(page.items.map((category) => category.isActive)).toEqual([true, false]);
  });

  it('creates an active category', async () => {
    const { service, categories } = createService();

    const created = await service.createCategory({ name: '  Power Tools  ', description: '  Hand tools  ' });

    expect(created).toMatchObject({
      parentId: null,
      name: 'Power Tools',
      slug: 'power-tools',
      description: 'Hand tools',
      isActive: true,
    });
    expect(categories.save).toHaveBeenCalledTimes(1);
  });

  it('updates the category name and slug', async () => {
    const { service, categories, active } = createService();
    categories.findOne.mockResolvedValueOnce(active);

    const updated = await service.updateCategory(CATEGORY_ID, { name: 'Power Drills' });

    expect(updated.name).toBe('Power Drills');
    expect(updated.slug).toBe('power-drills');
    expect(updated.isActive).toBe(true);
  });

  it('deactivates and reactivates only the category', async () => {
    const { service, categories, active } = createService();
    categories.findOne.mockResolvedValue(active);

    await service.updateCategory(CATEGORY_ID, { isActive: false });
    expect(active.isActive).toBe(false);
    expect(active.slug).toBe('drills');
    expect(product.isActive).toBe(true);
    expect(variant.isActive).toBe(true);

    await service.updateCategory(CATEGORY_ID, { isActive: true });
    expect(active.isActive).toBe(true);
    expect(product.isActive).toBe(true);
    expect(variant.isActive).toBe(true);
    expect(categories.save).toHaveBeenCalledTimes(2);
  });

  it('shows still-active products in the public catalog after reactivation', async () => {
    const { service, categories, active } = createService();
    active.isActive = false;
    categories.findOne.mockResolvedValue(active);
    await service.updateCategory(CATEGORY_ID, { isActive: true });

    const productBuilder = queryBuilder([product]);
    const products = {
      createQueryBuilder: jest.fn().mockReturnValue(productBuilder),
      save: jest.fn(),
    };
    const variants = { save: jest.fn() };
    const productsService = new ProductsService(
      products as never,
      variants as never,
      {} as never,
      { findOne: jest.fn() } as never,
      {} as never,
    );

    const page = await productsService.listProducts({ pageSize: 25 });

    expect(active.isActive).toBe(true);
    expect(productBuilder.where).toHaveBeenCalledWith('product.is_active = true');
    expect(productBuilder.andWhere).toHaveBeenCalledWith('category.is_active = true');
    expect(page.items).toEqual([product]);
    expect(product.isActive).toBe(true);
    expect(variant.isActive).toBe(true);
    expect(products.save).not.toHaveBeenCalled();
    expect(variants.save).not.toHaveBeenCalled();
  });

  it('returns a conflict when the slug already exists', async () => {
    const { service, categories, active, inactive } = createService();
    categories.findOne.mockImplementation(async (query: { where: { id?: string; slug?: string } }) => {
      if (query.where.slug === 'drills') return active;
      if (query.where.id === OTHER_CATEGORY_ID) return inactive;
      return null;
    });

    await expect(service.createCategory({ name: 'Drills' })).rejects.toThrow(
      'CATEGORY_SLUG_ALREADY_EXISTS',
    );
    await expect(service.updateCategory(OTHER_CATEGORY_ID, { name: 'Drills' })).rejects.toThrow(
      'CATEGORY_SLUG_ALREADY_EXISTS',
    );
  });

  it('maps a database unique violation to the same slug conflict', async () => {
    const { service, categories } = createService();
    categories.save.mockRejectedValue({ driverError: { code: '23505' } });

    await expect(service.createCategory({ name: 'Drills' })).rejects.toThrow(
      'CATEGORY_SLUG_ALREADY_EXISTS',
    );
  });

  it('returns 404 when the category does not exist', async () => {
    const { service } = createService();

    await expect(service.updateCategory(CATEGORY_ID, { isActive: false })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects an invalid category payload', async () => {
    const created = new CreateCategoryDto();
    created.name = 'A';
    const createErrors = await validate(created);
    expect(createErrors.some((error) => error.property === 'name')).toBe(true);

    const updated = new UpdateCategoryDto();
    updated.isActive = 'no' as unknown as boolean;
    const updateErrors = await validate(updated);
    expect(updateErrors.some((error) => error.property === 'isActive')).toBe(true);
  });
});

describe('Admin category access', () => {
  const catalogRoles = ['ADMIN', 'SUPER_ADMIN'];

  function context(controller: new (...args: never[]) => { update?: unknown; review?: unknown; list?: unknown }, roles: string[]) {
    const prototype = controller.prototype;
    return {
      getHandler: () => prototype.update ?? prototype.review ?? prototype.list,
      getClass: () => controller,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: 'user-1', roles, permissions: [] } }),
      }),
    } as never;
  }

  it('allows ADMIN and SUPER_ADMIN to manage and review categories', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);
    const controllers = [AdminCategoriesController, AdminCategoryRequestsController];

    for (const controller of controllers) {
      expect(reflector.get(ROLES_KEY, controller)).toEqual(catalogRoles);
      expect(guard.canActivate(context(controller, ['ADMIN']))).toBe(true);
      expect(guard.canActivate(context(controller, ['SUPER_ADMIN']))).toBe(true);
      expect(() => guard.canActivate(context(controller, ['CLIENT']))).toThrow(ForbiddenException);
    }
    expect(reflector.get(PUBLIC_KEY, AdminCategoriesController.prototype.list)).toBeUndefined();
    expect(reflector.get(PUBLIC_KEY, AdminCategoryRequestsController.prototype.review)).toBeUndefined();
    expect(reflector.get(PUBLIC_KEY, CategoriesController.prototype.list)).toBe(true);
    expect(reflector.get(PUBLIC_KEY, CategoriesController.prototype.getCategory)).toBe(true);
    expect(reflector.get(ROLES_KEY, AdminAccountsController)).toEqual(['SUPER_ADMIN']);
  });

  it('validates the category id on update', () => {
    const metadata = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      AdminCategoriesController,
      'update',
    ) as Record<string, { data?: string; pipes?: unknown[] }>;
    const parameter = Object.values(metadata).find((entry) => entry.data === 'categoryId');
    expect(parameter?.pipes).toEqual([ParseUUIDPipe]);
  });
});
