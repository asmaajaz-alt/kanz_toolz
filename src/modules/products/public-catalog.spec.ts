import 'reflect-metadata';
import { ProductListQueryDto } from './dto/product.dto';
import { BadRequestException, ParseUUIDPipe, ValidationPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common/enums/request-method.enum';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY } from '../auth/auth.decorators';
import { CategoriesController } from '../categories/controllers/categories.controller';
import { ProductsController } from './controllers/products.controller';

const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

function isPublic(handler: (...args: never[]) => unknown): boolean {
  return new Reflector().get<boolean>(PUBLIC_KEY, handler) === true;
}

function pipesFor(
  controller: new (...args: never[]) => unknown,
  methodName: string,
  parameterName: string,
): unknown[] {
  const metadata = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controller,
    methodName,
  ) as Record<string, { data?: string; pipes?: unknown[] }> | undefined;
  const parameter = Object.values(metadata ?? {}).find((entry) => entry.data === parameterName);
  return parameter?.pipes ?? [];
}

describe('Public catalog access', () => {
  it('allows anonymous category and product reads', () => {
    expect(isPublic(CategoriesController.prototype.list)).toBe(true);
    expect(isPublic(CategoriesController.prototype.getCategory)).toBe(true);
    expect(isPublic(ProductsController.prototype.list)).toBe(true);
    expect(isPublic(ProductsController.prototype.getProduct)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, CategoriesController)).toBe('categories');
    expect(Reflect.getMetadata(PATH_METADATA, ProductsController)).toBe('products');
    expect(Reflect.getMetadata(METHOD_METADATA, CategoriesController.prototype.getCategory))
      .toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, CategoriesController.prototype.getCategory))
      .toBe(':categoryId');
  });

  it('validates public category and product identifiers as UUIDs', () => {
    expect(pipesFor(CategoriesController, 'getCategory', 'categoryId')).toEqual([ParseUUIDPipe]);
    expect(pipesFor(ProductsController, 'getProduct', 'productId')).toEqual([ParseUUIDPipe]);
    expect(Reflect.getMetadata('design:paramtypes', ProductsController.prototype, 'list')).toEqual([ProductListQueryDto]);
  });

  it('rejects an invalid public identifier and allows an omitted category filter', async () => {
    const required = new ParseUUIDPipe();
    const metadata = { type: 'param' as const, metatype: String, data: 'categoryId' };
    await expect(required.transform('not-a-uuid', metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(required.transform(CATEGORY_ID, metadata)).resolves.toBe(CATEGORY_ID);

    const query = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const queryMetadata = { type: 'query' as const, metatype: ProductListQueryDto };
    await expect(query.transform({}, queryMetadata)).resolves.toMatchObject({ pageSize: 25 });
    await expect(query.transform({ categoryId: CATEGORY_ID }, queryMetadata)).resolves.toMatchObject({ categoryId: CATEGORY_ID });
    await expect(query.transform({ categoryId: 'invalid' }, queryMetadata)).rejects.toBeInstanceOf(BadRequestException);
  });
});
