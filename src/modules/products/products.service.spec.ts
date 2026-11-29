import { NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service';

const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const ACTIVE_VARIANT_ID = '33333333-3333-4333-8333-333333333333';

function queryBuilder(rows: unknown[]) {
  return {
    innerJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  };
}

describe('ProductsService public catalog', () => {
  const product = {
    id: PRODUCT_ID,
    categoryId: CATEGORY_ID,
    name: 'Drill',
    description: null,
    brand: null,
    safetyInstructions: null,
    isActive: true,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
  };
  const category = {
    id: CATEGORY_ID,
    name: 'Drills',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  };
  const activeVariant = {
    id: ACTIVE_VARIANT_ID,
    productId: PRODUCT_ID,
    name: '18V',
    isActive: true,
    createdAt: new Date('2026-01-03T00:00:00.000Z'),
  };

  function createService(options?: {
    product?: typeof product | null;
    category?: typeof category | null;
  }) {
    const builder = queryBuilder([product]);
    const products = {
      createQueryBuilder: jest.fn().mockReturnValue(builder),
      findOne: jest.fn().mockResolvedValue(
        options && 'product' in options ? options.product : product,
      ),
    };
    const variants = {
      find: jest.fn().mockResolvedValue([activeVariant]),
    };
    const categories = {
      findOne: jest.fn().mockResolvedValue(
        options && 'category' in options ? options.category : category,
      ),
    };
    const service = new ProductsService(
      products as never,
      variants as never,
      {} as never,
      categories as never,
      {} as never,
    );
    return { service, products, variants, categories, builder };
  }

  it('lists only active products in active categories', async () => {
    const { service, builder } = createService();

    const page = await service.listProducts({ pageSize: 25 }, CATEGORY_ID);

    expect(builder.where).toHaveBeenCalledWith('product.is_active = true');
    expect(builder.andWhere).toHaveBeenCalledWith('category.is_active = true');
    expect(builder.andWhere).toHaveBeenCalledWith(
      'product.category_id = :categoryId',
      { categoryId: CATEGORY_ID },
    );
    expect(page.items).toEqual([expect.objectContaining({ id: PRODUCT_ID })]);
    expect(page.nextCursor).toBeNull();
  });

  it('returns product details with active variants only', async () => {
    const { service, products, categories, variants } = createService();

    const result = await service.getProduct(PRODUCT_ID);

    expect(products.findOne).toHaveBeenCalledWith({
      where: { id: PRODUCT_ID, isActive: true },
    });
    expect(categories.findOne).toHaveBeenCalledWith({
      where: { id: CATEGORY_ID, isActive: true },
    });
    expect(variants.find).toHaveBeenCalledWith({
      where: { productId: PRODUCT_ID, isActive: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    expect(result.variants).toEqual([activeVariant]);
    expect(result.variants.every((variant) => variant.isActive)).toBe(true);
  });

  it('returns 404 when the product is missing or inactive', async () => {
    const { service, variants } = createService({ product: null });

    await expect(service.getProduct(PRODUCT_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(variants.find).not.toHaveBeenCalled();
  });

  it('returns 404 when the product category is missing or inactive', async () => {
    const { service, variants } = createService({ category: null });

    await expect(service.getProduct(PRODUCT_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(variants.find).not.toHaveBeenCalled();
  });
});
