import 'reflect-metadata';
import { BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common/enums/request-method.enum';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY } from '../auth/auth.decorators';
import {
  AdminCategoryRequestsController,
  CategoriesController,
} from '../categories/categories.controller';
import {
  AdminProductRequestsController,
  ProductsController,
} from './products.controller';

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

  it('keeps request and review workflows authenticated', () => {
    expect(isPublic(CategoriesController.prototype.listOwnRequests)).toBe(false);
    expect(isPublic(CategoriesController.prototype.createRequest)).toBe(false);
    expect(isPublic(CategoriesController.prototype.getOwnRequest)).toBe(false);
    expect(isPublic(ProductsController.prototype.listOwnRequests)).toBe(false);
    expect(isPublic(ProductsController.prototype.createRequest)).toBe(false);
    expect(isPublic(ProductsController.prototype.getOwnRequest)).toBe(false);
    expect(isPublic(AdminCategoryRequestsController.prototype.list)).toBe(false);
    expect(isPublic(AdminCategoryRequestsController.prototype.review)).toBe(false);
    expect(isPublic(AdminProductRequestsController.prototype.list)).toBe(false);
    expect(isPublic(AdminProductRequestsController.prototype.review)).toBe(false);
  });

  it('validates public category and product identifiers as UUIDs', () => {
    expect(pipesFor(CategoriesController, 'getCategory', 'categoryId')).toEqual([ParseUUIDPipe]);
    expect(pipesFor(ProductsController, 'getProduct', 'productId')).toEqual([ParseUUIDPipe]);
    expect(pipesFor(ProductsController, 'list', 'categoryId')[0]).toBeInstanceOf(ParseUUIDPipe);
    expect(pipesFor(CategoriesController, 'getOwnRequest', 'requestId')).toEqual([]);
    expect(pipesFor(ProductsController, 'getOwnRequest', 'requestId')).toEqual([]);
  });

  it('rejects an invalid public identifier and allows an omitted category filter', async () => {
    const required = new ParseUUIDPipe();
    const metadata = { type: 'param' as const, metatype: String, data: 'categoryId' };
    await expect(required.transform('not-a-uuid', metadata)).rejects.toBeInstanceOf(BadRequestException);
    await expect(required.transform(CATEGORY_ID, metadata)).resolves.toBe(CATEGORY_ID);

    const optional = new ParseUUIDPipe({ optional: true });
    await expect(optional.transform(undefined as unknown as string, {
      type: 'query',
      metatype: String,
      data: 'categoryId',
    })).resolves.toBeUndefined();
  });
});
