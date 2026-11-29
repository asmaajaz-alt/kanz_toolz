import { ConflictException } from '@nestjs/common';
import { CategoryEntity, CategoryRequestEntity } from './entities/categories.entities';
import { CategoriesService } from './categories.service';

const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQUEST_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

function lookup(result: unknown) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(result),
  };
}

describe('Category request workflow', () => {
  function createService() {
    const request = {
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      reviewedBy: null as string | null,
      name: 'Drills',
      description: 'Hand tools',
      status: 'PENDING' as 'PENDING' | 'APPROVED' | 'REJECTED',
      rejectionReason: null as string | null,
      approvedCategoryId: null as string | null,
      reviewedAt: null as Date | null,
    };
    const categoryLookup = lookup(null);
    const requestLookup = lookup(null);
    const categories = {
      createQueryBuilder: jest.fn().mockReturnValue(categoryLookup),
    };
    const requests = {
      createQueryBuilder: jest.fn().mockReturnValue(requestLookup),
      create: jest.fn((value: typeof request) => ({ ...value, id: REQUEST_ID })),
      save: jest.fn(async (value: typeof request) => value),
    };
    const requestRepository = {
      findOne: jest.fn().mockResolvedValue(request),
      save: jest.fn(async (value: typeof request) => value),
    };
    const categoryRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value: Record<string, unknown>) => ({ id: CATEGORY_ID, ...value })),
      save: jest.fn(async (value: { id: string }) => value),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === CategoryRequestEntity) return requestRepository;
        if (entity === CategoryEntity) return categoryRepository;
        throw new Error(`Unexpected repository ${(entity as { name?: string }).name ?? 'unknown'}`);
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (transactionManager: typeof manager) => unknown) => work(manager)),
    };
    const service = new CategoriesService(
      categories as never,
      requests as never,
      dataSource as never,
    );
    return { service, requests, request, requestRepository, categoryRepository, manager };
  }

  it('submits a category request for the calling user', async () => {
    const { service, requests } = createService();

    const created = await service.createRequest(OWNER_ID, {
      name: '  Drills  ',
      description: '  Hand tools  ',
    });

    expect(created).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      name: 'Drills',
      description: 'Hand tools',
      status: 'PENDING',
      approvedCategoryId: null,
      rejectionReason: null,
    });
    expect(requests.save).toHaveBeenCalledTimes(1);
  });

  it('approves a category request and stores the owner and new category', async () => {
    const { service, request, requestRepository, categoryRepository } = createService();

    const reviewed = await service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'APPROVED' });

    expect(requestRepository.findOne).toHaveBeenCalledWith({
      where: { id: REQUEST_ID },
      lock: { mode: 'pessimistic_write' },
    });
    expect(categoryRepository.save).toHaveBeenCalledTimes(1);
    expect(categoryRepository.save).toHaveBeenCalledWith(expect.objectContaining({
      id: CATEGORY_ID,
      name: 'Drills',
      slug: 'drills',
      isActive: true,
    }));
    expect(reviewed).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      reviewedBy: ADMIN_ID,
      status: 'APPROVED',
      approvedCategoryId: CATEGORY_ID,
      rejectionReason: null,
    });
    expect(request.requestedBy).toBe(OWNER_ID);
  });

  it('rejects a category request with or without a reason and creates no category', async () => {
    const withReason = createService();
    const reasoned = await withReason.service.reviewRequest(ADMIN_ID, REQUEST_ID, {
      status: 'REJECTED',
      rejectionReason: '  Already covered  ',
    });
    expect(reasoned).toMatchObject({
      id: REQUEST_ID,
      requestedBy: OWNER_ID,
      status: 'REJECTED',
      rejectionReason: 'Already covered',
      approvedCategoryId: null,
    });
    expect(withReason.categoryRepository.save).not.toHaveBeenCalled();

    const withoutReason = createService();
    const plain = await withoutReason.service.reviewRequest(ADMIN_ID, REQUEST_ID, {
      status: 'REJECTED',
    });
    expect(plain).toMatchObject({
      requestedBy: OWNER_ID,
      status: 'REJECTED',
      rejectionReason: null,
      approvedCategoryId: null,
    });
    expect(withoutReason.categoryRepository.save).not.toHaveBeenCalled();
  });

  it('rejects a second review of the same category request', async () => {
    const { service, request, categoryRepository } = createService();

    await service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'APPROVED' });

    await expect(service.reviewRequest(ADMIN_ID, REQUEST_ID, { status: 'REJECTED' }))
      .rejects.toThrow(new ConflictException('CATEGORY_REQUEST_ALREADY_REVIEWED'));
    expect(request.status).toBe('APPROVED');
    expect(categoryRepository.save).toHaveBeenCalledTimes(1);
  });
});
