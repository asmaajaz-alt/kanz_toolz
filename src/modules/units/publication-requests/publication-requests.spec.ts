import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ParseUUIDPipe,
  ValidationPipe,
} from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY, ROLES_KEY } from '../../auth/auth.decorators';
import { RolesGuard } from '../../auth/auth.guards';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import { MediaEntity } from '../../media/entities/media.entity';
import { ProductEntity, ProductVariantEntity } from '../../products/entities/products.entities';
import { CreatePublicationRequestDto, ReviewPublicationRequestDto } from './dto/publication-request.dto';
import {
  PublicationRequestEntity,
  PublicationRequestMediaEntity,
} from '../entities/publication-request.entity';
import { UnitEntity, UnitMediaEntity } from '../entities/units.entities';
import {
  AdminPublicationRequestsController,
  PublicationRequestsController,
} from './controllers/publication-requests.controller';
import { PublicationRequestsService } from './services/publication-requests.service';

const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQUEST_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const UNIT_ID = '44444444-4444-4444-8444-444444444444';
const MEDIA_ID = '55555555-5555-4555-8555-555555555555';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function queryBuilder(rows: unknown[]) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  };
}

function repository(id?: string) {
  return {
    findOne: jest.fn().mockResolvedValue(null),
    find: jest.fn().mockResolvedValue([]),
    create: jest.fn((value: Record<string, unknown>) => ({ ...value, ...(id ? { id } : {}) })),
    save: jest.fn(async (value: { id?: string }) => ({ ...value, id: value.id ?? id })),
  };
}

function createHarness() {
  const request = {
    id: REQUEST_ID,
    requestedBy: OWNER_ID,
    title: 'Owner drill',
    description: 'Cordless',
    conditionGrade: 'GOOD' as const,
    specifications: { voltage: '18V' },
    rentalPrice: '1250.00',
    status: 'PENDING' as const,
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    unitId: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const requests = {
    ...repository(REQUEST_ID),
    createQueryBuilder: jest.fn().mockReturnValue(queryBuilder([request])),
    findOne: jest.fn(async () => request),
  };
  const requestMedia = repository();
  const media = repository();
  const categories = repository(CATEGORY_ID);
  const products = repository(PRODUCT_ID);
  const variants = repository(VARIANT_ID);
  const units = repository(UNIT_ID);
  const unitMedia = repository();
  const repositories = new Map<unknown, object>([
    [PublicationRequestEntity, requests],
    [PublicationRequestMediaEntity, requestMedia],
    [MediaEntity, media],
    [CategoryEntity, categories],
    [ProductEntity, products],
    [ProductVariantEntity, variants],
    [UnitEntity, units],
    [UnitMediaEntity, unitMedia],
  ]);
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      const resolved = repositories.get(entity);
      if (!resolved) throw new Error(`Unexpected repository ${(entity as { name?: string }).name}`);
      return resolved;
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (callback: (value: typeof manager) => Promise<unknown>) => callback(manager)),
  };
  const service = new PublicationRequestsService(
    requests as never,
    requestMedia as never,
    dataSource as never,
  );
  return {
    service,
    request,
    requests,
    requestMedia,
    media,
    categories,
    products,
    variants,
    units,
    unitMedia,
    manager,
  };
}

describe('Publication request submission', () => {
  it('stores tool information for the authenticated client and no catalog selection', async () => {
    const { service, requests, media, requestMedia } = createHarness();
    media.find.mockResolvedValue([{ id: MEDIA_ID, uploadedBy: OWNER_ID }]);

    const created = await service.create(OWNER_ID, {
      title: '  Owner drill  ',
      description: ' Cordless ',
      conditionGrade: 'GOOD',
      specifications: { voltage: '18V' },
      rentalPrice: 1250,
      mediaIds: [MEDIA_ID],
    });

    expect(created.requestedBy).toBe(OWNER_ID);
    expect(created.status).toBe('PENDING');
    expect(created.unitId).toBeNull();
    expect(created.mediaIds).toEqual([MEDIA_ID]);
    expect(requests.save).toHaveBeenCalledWith(expect.objectContaining({
      requestedBy: OWNER_ID,
      title: 'Owner drill',
      description: 'Cordless',
      rentalPrice: '1250.00',
      status: 'PENDING',
    }));
    expect(requestMedia.save).toHaveBeenCalledWith([
      expect.objectContaining({ requestId: REQUEST_ID, mediaId: MEDIA_ID, sortOrder: 0 }),
    ]);
    expect(requests.save.mock.calls[0][0]).not.toHaveProperty('categoryId');
  });

  it('rejects media uploaded by another user', async () => {
    const { service, requests, media } = createHarness();
    media.find.mockResolvedValue([{ id: MEDIA_ID, uploadedBy: OTHER_ID }]);

    await expect(service.create(OWNER_ID, {
      title: 'Owner drill',
      rentalPrice: 1250,
      mediaIds: [MEDIA_ID],
    })).rejects.toBeInstanceOf(ForbiddenException);
    expect(requests.save).not.toHaveBeenCalled();
  });

  it('rejects catalog identifiers and unexpected properties', async () => {
    await expect(pipe.transform({
      title: 'Owner drill',
      rentalPrice: 1250,
      categoryId: CATEGORY_ID,
      productId: PRODUCT_ID,
      variantId: VARIANT_ID,
    }, { type: 'body', metatype: CreatePublicationRequestDto })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists and returns only the caller request', async () => {
    const { service, requests, requestMedia } = createHarness();
    requestMedia.find.mockResolvedValue([]);
    const builder = requests.createQueryBuilder.mock.results[0]?.value
      ?? requests.createQueryBuilder();

    const page = await service.listOwn(OWNER_ID, { pageSize: 25 });
    const own = await service.getOwn(OWNER_ID, REQUEST_ID);

    expect(builder.where).toHaveBeenCalledWith('request.requested_by = :userId', { userId: OWNER_ID });
    expect(page.items).toEqual([expect.objectContaining({ id: REQUEST_ID, requestedBy: OWNER_ID })]);
    expect(own.id).toBe(REQUEST_ID);

    requests.findOne.mockResolvedValueOnce({ ...own, requestedBy: OTHER_ID } as never);
    await expect(service.getOwn(OWNER_ID, REQUEST_ID)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Publication request review', () => {
  const existingDecision = {
    status: 'APPROVED' as const,
    category: { id: CATEGORY_ID },
    product: { id: PRODUCT_ID },
    variant: { id: VARIANT_ID },
  };

  function useExistingCatalog(harness: ReturnType<typeof createHarness>) {
    harness.categories.findOne.mockResolvedValue({ id: CATEGORY_ID, isActive: true });
    harness.products.findOne.mockResolvedValue({
      id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      isActive: true,
    });
    harness.variants.findOne.mockResolvedValue({
      id: VARIANT_ID,
      productId: PRODUCT_ID,
      isActive: true,
    });
  }

  it('lists and retrieves requests for an admin', async () => {
    const { service, requests } = createHarness();
    const builder = queryBuilder([{ id: REQUEST_ID, status: 'PENDING' }]);
    requests.createQueryBuilder.mockReturnValue(builder);

    const page = await service.list({ pageSize: 25, status: 'PENDING' });
    const details = await service.get(REQUEST_ID);

    expect(builder.andWhere).toHaveBeenCalledWith('request.status = :status', { status: 'PENDING' });
    expect(page.items).toEqual([expect.objectContaining({ id: REQUEST_ID })]);
    expect(details.id).toBe(REQUEST_ID);
    requests.findOne.mockResolvedValueOnce(null as never);
    await expect(service.get(REQUEST_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('approves against an existing active category, product, and variant and creates one owned unit', async () => {
    const harness = createHarness();
    useExistingCatalog(harness);
    harness.requestMedia.find.mockResolvedValue([
      { requestId: REQUEST_ID, mediaId: MEDIA_ID, sortOrder: 0 },
    ]);

    const reviewed = await harness.service.review(ADMIN_ID, REQUEST_ID, existingDecision);

    expect(harness.categories.save).not.toHaveBeenCalled();
    expect(harness.products.save).not.toHaveBeenCalled();
    expect(harness.variants.save).not.toHaveBeenCalled();
    expect(harness.units.save).toHaveBeenCalledTimes(1);
    expect(harness.units.save).toHaveBeenCalledWith(expect.objectContaining({
      id: UNIT_ID,
      ownerUserId: OWNER_ID,
      ownershipType: 'PROVIDER_OWNED',
      variantId: VARIANT_ID,
      approvalStatus: 'APPROVED',
      shipmentStatus: 'PENDING_SHIPMENT',
      operationalStatus: 'ACTIVE',
      rentalPrice: '1250.00',
    }));
    expect(harness.unitMedia.save).toHaveBeenCalledWith([
      expect.objectContaining({ unitId: UNIT_ID, mediaId: MEDIA_ID, sortOrder: 0 }),
    ]);
    expect(reviewed.requestedBy).toBe(OWNER_ID);
    expect(reviewed.unitId).toBe(UNIT_ID);
    expect(reviewed.status).toBe('APPROVED');
    expect(harness.requests.findOne).toHaveBeenCalledWith({
      where: { id: REQUEST_ID },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('approves by creating a related category, product, and variant', async () => {
    const { service, categories, products, variants, units } = createHarness();

    const reviewed = await service.review(ADMIN_ID, REQUEST_ID, {
      status: 'APPROVED',
      category: { name: ' Drills ', description: ' Power tools ' },
      product: { name: ' Portable drill ', brand: ' Kanz ' },
      variant: { name: ' 18V ', specifications: { voltage: '18V' } },
    });

    expect(categories.save).toHaveBeenCalledWith(expect.objectContaining({
      id: CATEGORY_ID,
      name: 'Drills',
      slug: 'drills',
      description: 'Power tools',
      isActive: true,
    }));
    expect(products.save).toHaveBeenCalledWith(expect.objectContaining({
      id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      name: 'Portable drill',
      brand: 'Kanz',
      isActive: true,
    }));
    expect(variants.save).toHaveBeenCalledWith(expect.objectContaining({
      id: VARIANT_ID,
      productId: PRODUCT_ID,
      name: '18V',
      specifications: { voltage: '18V' },
      isActive: true,
    }));
    expect(units.save).toHaveBeenCalledTimes(1);
    expect(units.save).toHaveBeenCalledWith(expect.objectContaining({
      variantId: VARIANT_ID,
      ownerUserId: OWNER_ID,
      ownershipType: 'PROVIDER_OWNED',
    }));
    expect(reviewed.unitId).toBe(UNIT_ID);
  });

  it('rejects invalid or inactive catalog selections without creating a unit', async () => {
    const inactiveCategory = createHarness();
    await expect(inactiveCategory.service.review(ADMIN_ID, REQUEST_ID, existingDecision))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(inactiveCategory.units.save).not.toHaveBeenCalled();

    const inactiveProduct = createHarness();
    inactiveProduct.categories.findOne.mockResolvedValue({ id: CATEGORY_ID, isActive: true });
    inactiveProduct.products.findOne.mockResolvedValue({
      id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      isActive: false,
    });
    await expect(inactiveProduct.service.review(ADMIN_ID, REQUEST_ID, existingDecision))
      .rejects.toThrow('PRODUCT_INACTIVE');

    const mismatchedProduct = createHarness();
    mismatchedProduct.categories.findOne.mockResolvedValue({ id: CATEGORY_ID, isActive: true });
    mismatchedProduct.products.findOne.mockResolvedValue({
      id: PRODUCT_ID,
      categoryId: OTHER_ID,
      isActive: true,
    });
    await expect(mismatchedProduct.service.review(ADMIN_ID, REQUEST_ID, existingDecision))
      .rejects.toThrow('PRODUCT_CATEGORY_MISMATCH');

    const inactiveVariant = createHarness();
    useExistingCatalog(inactiveVariant);
    inactiveVariant.variants.findOne.mockResolvedValue({
      id: VARIANT_ID,
      productId: PRODUCT_ID,
      isActive: false,
    });
    await expect(inactiveVariant.service.review(ADMIN_ID, REQUEST_ID, existingDecision))
      .rejects.toThrow('PRODUCT_VARIANT_NOT_FOUND');

    const mismatchedVariant = createHarness();
    useExistingCatalog(mismatchedVariant);
    mismatchedVariant.variants.findOne.mockResolvedValue({
      id: VARIANT_ID,
      productId: OTHER_ID,
      isActive: true,
    });
    await expect(mismatchedVariant.service.review(ADMIN_ID, REQUEST_ID, existingDecision))
      .rejects.toThrow('VARIANT_PRODUCT_MISMATCH');
    expect(mismatchedVariant.units.save).not.toHaveBeenCalled();
  });

  it('rejects a request with or without a reason and creates nothing', async () => {
    const withReason = createHarness();
    const reasoned = await withReason.service.review(ADMIN_ID, REQUEST_ID, {
      status: 'REJECTED',
      rejectionReason: '  Incomplete details  ',
    });
    expect(reasoned.status).toBe('REJECTED');
    expect(reasoned.rejectionReason).toBe('Incomplete details');
    expect(reasoned.unitId).toBeNull();
    expect(withReason.units.save).not.toHaveBeenCalled();
    expect(withReason.categories.save).not.toHaveBeenCalled();
    expect(withReason.manager.getRepository).not.toHaveBeenCalledWith(UnitEntity);

    const withoutReason = createHarness();
    const plain = await withoutReason.service.review(ADMIN_ID, REQUEST_ID, { status: 'REJECTED' });
    expect(plain.rejectionReason).toBeNull();
    expect(withoutReason.units.save).not.toHaveBeenCalled();
  });

  it('rejects a repeated review and does not create another unit', async () => {
    const harness = createHarness();
    useExistingCatalog(harness);

    await harness.service.review(ADMIN_ID, REQUEST_ID, existingDecision);
    await expect(harness.service.review(ADMIN_ID, REQUEST_ID, { status: 'REJECTED' }))
      .rejects.toThrow('PUBLICATION_REQUEST_ALREADY_REVIEWED');

    expect(harness.units.save).toHaveBeenCalledTimes(1);
    expect(harness.requests.findOne).toHaveBeenCalledWith(expect.objectContaining({
      lock: { mode: 'pessimistic_write' },
    }));
  });

  it('requires catalog decisions only when approving', async () => {
    await expect(pipe.transform({ status: 'APPROVED' }, {
      type: 'body',
      metatype: ReviewPublicationRequestDto,
    })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ status: 'REJECTED' }, {
      type: 'body',
      metatype: ReviewPublicationRequestDto,
    })).resolves.toEqual(expect.objectContaining({ status: 'REJECTED' }));
  });
});

describe('Publication request access', () => {
  function context(
    controller: new (...args: never[]) => { create?: unknown; review?: unknown; list?: unknown },
    roles: string[],
  ) {
    const prototype = controller.prototype;
    return {
      getHandler: () => prototype.create ?? prototype.review ?? prototype.list,
      getClass: () => controller,
      switchToHttp: () => ({
        getRequest: () => ({ user: { sub: OWNER_ID, roles, permissions: [] } }),
      }),
    } as never;
  }

  it('allows a client to submit and an admin or super admin to review', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);

    expect(reflector.get(ROLES_KEY, PublicationRequestsController)).toEqual(['CLIENT']);
    expect(guard.canActivate(context(PublicationRequestsController, ['CLIENT']))).toBe(true);
    expect(() => guard.canActivate(context(PublicationRequestsController, ['ADMIN']))).toThrow(ForbiddenException);
    expect(reflector.get(ROLES_KEY, AdminPublicationRequestsController)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    expect(guard.canActivate(context(AdminPublicationRequestsController, ['ADMIN']))).toBe(true);
    expect(guard.canActivate(context(AdminPublicationRequestsController, ['SUPER_ADMIN']))).toBe(true);
    expect(() => guard.canActivate(context(AdminPublicationRequestsController, ['CLIENT']))).toThrow(ForbiddenException);
    expect(reflector.get(PUBLIC_KEY, PublicationRequestsController.prototype.create)).toBeUndefined();
    expect(reflector.get(PUBLIC_KEY, AdminPublicationRequestsController.prototype.review)).toBeUndefined();
  });

  it('validates publication request ids as UUIDs', () => {
    const metadata = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      PublicationRequestsController,
      'getMine',
    ) as Record<string, { data?: string; pipes?: unknown[] }>;
    const parameter = Object.values(metadata).find((entry) => entry.data === 'requestId');
    expect(parameter?.pipes).toEqual([ParseUUIDPipe]);
  });
});
