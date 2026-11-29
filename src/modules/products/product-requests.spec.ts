import { ConflictException } from '@nestjs/common';
import { ProductRequestEntity } from './entities/product-request.entity';
import { ProductEntity, ProductVariantEntity } from './entities/products.entities';
import { ProductsService } from './products.service';

const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQUEST_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';

function lookup(result: unknown) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(result),
  };
}

describe('Product request workflow', () => {
  function createService() {
    const request = {
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      reviewedBy: null as string | null,
      categoryId: CATEGORY_ID,
      name: 'Drill',
      description: 'Cordless',
      brand: 'Kanz',
      safetyInstructions: 'Wear protection',
      variantName: '18V',
      specifications: { voltage: '18V' } as Record<string, unknown> | null,
      status: 'PENDING' as 'PENDING' | 'APPROVED' | 'REJECTED',
      rejectionReason: null as string | null,
      approvedProductId: null as string | null,
      approvedVariantId: null as string | null,
      reviewedAt: null as Date | null,
    };
    const categories = {
      findOne: jest.fn().mockResolvedValue({ id: CATEGORY_ID, isActive: true }),
    };
    const requests = {
      createQueryBuilder: jest.fn().mockReturnValue(lookup(null)),
      create: jest.fn((value: typeof request) => ({ ...value, id: REQUEST_ID })),
      save: jest.fn(async (value: typeof request) => value),
    };
    const requestRepository = {
      findOne: jest.fn().mockResolvedValue(request),
      save: jest.fn(async (value: typeof request) => value),
    };
    const productRepository = {
      create: jest.fn((value: Record<string, unknown>) => ({ id: PRODUCT_ID, ...value })),
      save: jest.fn(async (value: { id: string }) => value),
    };
    const variantRepository = {
      create: jest.fn((value: Record<string, unknown>) => ({ id: VARIANT_ID, ...value })),
      save: jest.fn(async (value: { id: string }) => value),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === ProductRequestEntity) return requestRepository;
        if (entity === ProductEntity) return productRepository;
        if (entity === ProductVariantEntity) return variantRepository;
        throw new Error(`Unexpected repository ${(entity as { name?: string }).name ?? 'unknown'}`);
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (transactionManager: typeof manager) => unknown) => work(manager)),
    };
    const service = new ProductsService(
      {} as never,
      {} as never,
      requests as never,
      categories as never,
      dataSource as never,
    );
    return {
      service,
      requests,
      categories,
      request,
      requestRepository,
      productRepository,
      variantRepository,
      manager,
    };
  }

  it('submits a product request for the calling user and an active category', async () => {
    const { service, requests, categories } = createService();

    const created = await service.createRequest(OWNER_ID, {
      categoryId: CATEGORY_ID,
      name: '  Drill  ',
      description: 'Cordless',
      brand: 'Kanz',
      variantName: '  18V  ',
      specifications: { voltage: '18V' },
    });

    expect(categories.findOne).toHaveBeenCalledWith({
      where: { id: CATEGORY_ID, isActive: true },
    });
    expect(created).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      categoryId: CATEGORY_ID,
      name: 'Drill',
      variantName: '18V',
      status: 'PENDING',
      approvedProductId: null,
      approvedVariantId: null,
    });
    expect(requests.save).toHaveBeenCalledTimes(1);
  });

  it('approves one product and one variant for the request owner and does not access a unit', async () => {
    const { service, request, requestRepository, productRepository, variantRepository, manager } = createService();

    const reviewed = await service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'APPROVED' });

    expect(requestRepository.findOne).toHaveBeenCalledWith({
      where: { id: REQUEST_ID },
      lock: { mode: 'pessimistic_write' },
    });
    expect(productRepository.save).toHaveBeenCalledTimes(1);
    expect(variantRepository.save).toHaveBeenCalledTimes(1);
    expect(variantRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      id: VARIANT_ID,
      productId: PRODUCT_ID,
      name: '18V',
      isActive: true,
    }));
    expect(manager.getRepository.mock.calls.map(([entity]) => entity)).toEqual([
      ProductRequestEntity,
      ProductEntity,
      ProductVariantEntity,
    ]);
    expect(reviewed).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      reviewedBy: ADMIN_ID,
      status: 'APPROVED',
      approvedProductId: PRODUCT_ID,
      approvedVariantId: VARIANT_ID,
      rejectionReason: null,
    });
    expect(request.requestedBy).toBe(OWNER_ID);
  });

  it('rejects a product request with or without a reason and creates no product or variant', async () => {
    const withReason = createService();
    const reasoned = await withReason.service.reviewRequest(ADMIN_ID, REQUEST_ID, {
      status: 'REJECTED',
      rejectionReason: '  Incomplete details  ',
    });
    expect(reasoned).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      status: 'REJECTED',
      rejectionReason: 'Incomplete details',
      approvedProductId: null,
      approvedVariantId: null,
    });
    expect(withReason.productRepository.save).not.toHaveBeenCalled();
    expect(withReason.variantRepository.save).not.toHaveBeenCalled();

    const withoutReason = createService();
    const plain = await withoutReason.service.reviewRequest(ADMIN_ID, REQUEST_ID, {
      status: 'REJECTED',
    });
    expect(plain).toMatchObject({
      requestedBy: OWNER_ID,
      status: 'REJECTED',
      rejectionReason: null,
      approvedProductId: null,
      approvedVariantId: null,
    });
    expect(withoutReason.productRepository.save).not.toHaveBeenCalled();
    expect(withoutReason.variantRepository.save).not.toHaveBeenCalled();
  });

  it('rejects a second review of the same product request', async () => {
    const { service, request, productRepository, variantRepository } = createService();

    await service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'APPROVED' });

    await expect(service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'REJECTED' }))
      .rejects.toThrow(new ConflictException('PRODUCT_REQUEST_ALREADY_REVIEWED'));
    expect(request.status).toBe('APPROVED');
    expect(productRepository.save).toHaveBeenCalledTimes(1);
    expect(variantRepository.save).toHaveBeenCalledTimes(1);
  });
});
