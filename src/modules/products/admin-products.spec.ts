import 'reflect-metadata';
import { ForbiddenException, NotFoundException, ParseUUIDPipe } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { validate } from 'class-validator';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY, ROLES_KEY } from '../auth/auth.decorators';
import { RolesGuard } from '../auth/auth.guards';
import {
  AdminProductRequestsController,
  AdminProductsController,
  AdminVariantsController,
  ProductsController,
} from './products.controller';
import { ProductsService } from './products.service';
import { CreateProductDto, CreateVariantDto, UpdateProductDto, UpdateVariantDto } from './dto/product.dto';

const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const SECOND_VARIANT_ID = '55555555-5555-4555-8555-555555555555';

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

describe('Admin product and variant management', () => {
  const category = { id: CATEGORY_ID, name: 'Drills', isActive: true };
  const unit = { id: '66666666-6666-4666-8666-666666666666', isActive: true };

  function createService() {
    const product = {
      id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      name: 'Drill',
      description: null as string | null,
      brand: null as string | null,
      safetyInstructions: null as string | null,
      isActive: true,
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    };
    const inactiveProduct = { ...product, id: '77777777-7777-4777-8777-777777777777', name: 'Saw', isActive: false };
    const variant = {
      id: VARIANT_ID,
      productId: PRODUCT_ID,
      name: '18V',
      sku: null as string | null,
      specifications: null as Record<string, unknown> | null,
      isActive: true,
      createdAt: new Date('2026-01-03T00:00:00.000Z'),
      updatedAt: new Date('2026-01-03T00:00:00.000Z'),
    };
    const inactiveVariant = { ...variant, id: SECOND_VARIANT_ID, name: '12V', isActive: false };
    const productBuilder = queryBuilder([product, inactiveProduct]);
    const variantBuilder = queryBuilder([variant, inactiveVariant]);
    const products = {
      createQueryBuilder: jest.fn().mockReturnValue(productBuilder),
      create: jest.fn((value: typeof product) => value),
      save: jest.fn(async (value: typeof product) => value),
      findOne: jest.fn().mockResolvedValue(product),
    };
    const variants = {
      createQueryBuilder: jest.fn().mockReturnValue(variantBuilder),
      create: jest.fn((value: typeof variant) => ({ ...value, id: VARIANT_ID })),
      save: jest.fn(async (value: typeof variant) => value),
      find: jest.fn().mockResolvedValue([variant]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    const categories = {
      findOne: jest.fn().mockResolvedValue(category),
    };
    const service = new ProductsService(
      products as never,
      variants as never,
      {} as never,
      categories as never,
      {} as never,
    );
    return { service, products, variants, categories, product, inactiveProduct, variant, inactiveVariant, productBuilder, variantBuilder };
  }

  it('lists active and inactive products', async () => {
    const { service, productBuilder, product, inactiveProduct } = createService();

    const page = await service.listAllProducts({ pageSize: 25 }, CATEGORY_ID);

    expect(productBuilder.where).not.toHaveBeenCalled();
    expect(productBuilder.andWhere).toHaveBeenCalledWith(
      'product.category_id = :categoryId',
      { categoryId: CATEGORY_ID },
    );
    expect(page.items).toEqual([product, inactiveProduct]);
  });

  it('creates a product without variants or units', async () => {
    const { service, products, variants } = createService();

    const created = await service.createProduct({
      categoryId: CATEGORY_ID,
      name: '  Hammer  ',
      description: '  Steel  ',
    });

    expect(created).toMatchObject({
      categoryId: CATEGORY_ID,
      name: 'Hammer',
      description: 'Steel',
      isActive: true,
    });
    expect(products.save).toHaveBeenCalledTimes(1);
    expect(variants.create).not.toHaveBeenCalled();
    expect(variants.save).not.toHaveBeenCalled();
    expect(unit.isActive).toBe(true);
  });

  it('updates, deactivates, and reactivates only the product', async () => {
    const { service, products, variants, product, variant } = createService();

    await service.updateProduct(PRODUCT_ID, { name: 'Impact Drill', isActive: false });
    expect(product.name).toBe('Impact Drill');
    expect(product.isActive).toBe(false);
    expect(variant.isActive).toBe(true);
    expect(unit.isActive).toBe(true);
    expect(variants.save).not.toHaveBeenCalled();

    await service.updateProduct(PRODUCT_ID, { isActive: true });
    expect(product.isActive).toBe(true);
    expect(products.save).toHaveBeenCalledTimes(2);
    expect(variants.save).not.toHaveBeenCalled();
  });

  it('lists active and inactive variants', async () => {
    const { service, variantBuilder, variant, inactiveVariant } = createService();

    const page = await service.listAllVariants(PRODUCT_ID, { pageSize: 25 });

    expect(variantBuilder.where).toHaveBeenCalledWith(
      'variant.product_id = :productId',
      { productId: PRODUCT_ID },
    );
    expect(page.items).toEqual([variant, inactiveVariant]);
  });

  it('creates repeated variant names without creating units', async () => {
    const { service, variants } = createService();

    const first = await service.createVariant(PRODUCT_ID, { name: '18V' });
    const second = await service.createVariant(PRODUCT_ID, { name: '18V', sku: 'DRILL-18' });

    expect(first.name).toBe('18V');
    expect(second.name).toBe('18V');
    expect(first.isActive).toBe(true);
    expect(second.sku).toBe('DRILL-18');
    expect(variants.save).toHaveBeenCalledTimes(2);
    expect(unit.isActive).toBe(true);
  });

  it('rejects a variant for a missing or inactive product', async () => {
    const { service, products, variants } = createService();
    products.findOne.mockResolvedValueOnce(null);
    await expect(service.createVariant(PRODUCT_ID, { name: '18V' })).rejects.toBeInstanceOf(NotFoundException);

    products.findOne.mockResolvedValueOnce({ id: PRODUCT_ID, isActive: false });
    await expect(service.createVariant(PRODUCT_ID, { name: '18V' })).rejects.toThrow('PRODUCT_INACTIVE');
    expect(variants.save).not.toHaveBeenCalled();
  });

  it('updates, deactivates, and reactivates only the variant', async () => {
    const { service, variants, variant } = createService();
    variants.findOne.mockResolvedValue(variant);

    await service.updateVariant(VARIANT_ID, { name: '20V', isActive: false });
    expect(variant.name).toBe('20V');
    expect(variant.isActive).toBe(false);
    expect(unit.isActive).toBe(true);

    await service.updateVariant(VARIANT_ID, { isActive: true });
    expect(variant.isActive).toBe(true);
    expect(variants.save).toHaveBeenCalledTimes(2);
  });

  it('returns a conflict for a duplicate SKU', async () => {
    const { service, variants } = createService();
    variants.findOne.mockResolvedValue({ id: SECOND_VARIANT_ID, sku: 'DRILL-18' });

    await expect(service.createVariant(PRODUCT_ID, { name: '18V', sku: 'DRILL-18' })).rejects.toThrow(
      'VARIANT_SKU_ALREADY_EXISTS',
    );
  });

  it('keeps inactive products and variants out of the public catalog', async () => {
    const { service, products, variants, categories, productBuilder } = createService();
    products.findOne.mockResolvedValue(null);

    await service.listProducts({ pageSize: 25 });
    await expect(service.getProduct(PRODUCT_ID)).rejects.toBeInstanceOf(NotFoundException);

    expect(productBuilder.where).toHaveBeenCalledWith('product.is_active = true');
    expect(productBuilder.andWhere).toHaveBeenCalledWith('category.is_active = true');
    expect(variants.find).not.toHaveBeenCalled();
    expect(categories.findOne).not.toHaveBeenCalled();
  });

  it('rejects invalid product and variant payloads', async () => {
    const product = new CreateProductDto();
    product.categoryId = 'not-a-uuid';
    product.name = 'A';
    const productErrors = await validate(product);
    expect(productErrors.map((error) => error.property)).toEqual(expect.arrayContaining(['categoryId', 'name']));

    const updated = new UpdateProductDto();
    updated.isActive = 'yes' as unknown as boolean;
    expect((await validate(updated)).some((error) => error.property === 'isActive')).toBe(true);

    const variant = new CreateVariantDto();
    variant.name = '';
    expect((await validate(variant)).some((error) => error.property === 'name')).toBe(true);

    const variantUpdate = new UpdateVariantDto();
    variantUpdate.isActive = 'no' as unknown as boolean;
    expect((await validate(variantUpdate)).some((error) => error.property === 'isActive')).toBe(true);
  });
});

describe('Admin product access', () => {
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

  function pipesFor(
    controller: new (...args: never[]) => unknown,
    methodName: string,
    parameterName: string,
  ): unknown[] {
    const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, methodName) as
      Record<string, { data?: string; pipes?: unknown[] }> | undefined;
    return Object.values(metadata ?? {}).find((entry) => entry.data === parameterName)?.pipes ?? [];
  }

  it('allows ADMIN and SUPER_ADMIN to manage and review products and variants', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);
    const controllers = [
      AdminProductsController,
      AdminProductRequestsController,
      AdminVariantsController,
    ];

    for (const controller of controllers) {
      expect(reflector.get(ROLES_KEY, controller)).toEqual(['ADMIN', 'SUPER_ADMIN']);
      expect(guard.canActivate(context(controller, ['ADMIN']))).toBe(true);
      expect(guard.canActivate(context(controller, ['SUPER_ADMIN']))).toBe(true);
      expect(() => guard.canActivate(context(controller, ['CLIENT']))).toThrow(ForbiddenException);
    }
    expect(reflector.get(PUBLIC_KEY, AdminProductsController.prototype.list)).toBeUndefined();
    expect(reflector.get(PUBLIC_KEY, AdminProductRequestsController.prototype.review)).toBeUndefined();
    expect(reflector.get(PUBLIC_KEY, ProductsController.prototype.list)).toBe(true);
    expect(reflector.get(PUBLIC_KEY, ProductsController.prototype.getProduct)).toBe(true);
  });

  it('validates product, variant, and category identifiers', () => {
    expect(pipesFor(AdminProductsController, 'update', 'productId')).toEqual([ParseUUIDPipe]);
    expect(pipesFor(AdminProductsController, 'createVariant', 'productId')).toEqual([ParseUUIDPipe]);
    expect(pipesFor(AdminProductsController, 'list', 'categoryId')[0]).toBeInstanceOf(ParseUUIDPipe);
    expect(pipesFor(AdminVariantsController, 'update', 'variantId')).toEqual([ParseUUIDPipe]);
  });
});
