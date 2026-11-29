import { NotFoundException } from '@nestjs/common';
import { CategoriesService } from './categories.service';

const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';

function queryBuilder(rows: unknown[]) {
  const builder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  };
  return builder;
}

describe('CategoriesService public catalog', () => {
  const activeCategory = {
    id: CATEGORY_ID,
    name: 'Drills',
    slug: 'drills',
    description: null,
    isActive: true,
    parentId: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  function createService(category: typeof activeCategory | null = activeCategory) {
    const builder = queryBuilder(category ? [category] : []);
    const categories = {
      createQueryBuilder: jest.fn().mockReturnValue(builder),
      findOne: jest.fn().mockResolvedValue(category),
    };
    const service = new CategoriesService(
      categories as never,
      {} as never,
      {} as never,
    );
    return { service, categories, builder };
  }

  it('lists only active categories', async () => {
    const { service, builder } = createService();

    const page = await service.listCategories({ pageSize: 25 });

    expect(builder.where).toHaveBeenCalledWith('category.is_active = true');
    expect(page.items).toEqual([expect.objectContaining({ id: CATEGORY_ID, isActive: true })]);
    expect(page.nextCursor).toBeNull();
  });

  it('returns an active category', async () => {
    const { service, categories } = createService();

    await expect(service.getCategory(CATEGORY_ID)).resolves.toEqual(activeCategory);
    expect(categories.findOne).toHaveBeenCalledWith({
      where: { id: CATEGORY_ID, isActive: true },
    });
  });

  it('returns 404 when a category is missing or inactive', async () => {
    const { service } = createService(null);

    await expect(service.getCategory(CATEGORY_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});
