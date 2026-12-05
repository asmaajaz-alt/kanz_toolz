import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  cursorPage,
  cursorPredicate,
  CursorQueryDto,
  parseCursor,
} from '../../../common/pagination/cursor-pagination';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import {
  ProductEntity,
  ProductVariantEntity,
} from '../entities/products.entities';
import {
  CreateProductDto,
  CreateVariantDto,
  UpdateProductDto,
  UpdateVariantDto,
} from '../dto/product.dto';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(ProductEntity) private readonly products: Repository<ProductEntity>,
    @InjectRepository(ProductVariantEntity) private readonly variants: Repository<ProductVariantEntity>,
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
  ) {}

  async listProducts(query: CursorQueryDto, categoryId?: string) {
    const cursor = parseCursor(query.cursor);
    const builder = this.products.createQueryBuilder('product')
      .innerJoin(CategoryEntity, 'category', 'category.id = product.category_id')
      .where('product.is_active = true')
      .andWhere('category.is_active = true')
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('product.id', 'DESC')
      .take(query.pageSize + 1);
    if (categoryId) builder.andWhere('product.category_id = :categoryId', { categoryId });
    if (cursor) {
      builder.andWhere(cursorPredicate('product'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: page.items,
      nextCursor: page.nextCursor,
    };
  }

  async getProduct(productId: string) {
    const product = await this.products.findOne({
      where: { id: productId, isActive: true },
    });
    if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
    const category = await this.categories.findOne({
      where: { id: product.categoryId, isActive: true },
    });
    if (!category) throw new NotFoundException('PRODUCT_NOT_FOUND');
    const variants = await this.variants.find({
      where: { productId, isActive: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return { ...product, category, variants };
  }

  async listAllProducts(query: CursorQueryDto, categoryId?: string) {
    const cursor = parseCursor(query.cursor);
    const builder = this.products.createQueryBuilder('product')
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('product.id', 'DESC')
      .take(query.pageSize + 1);
    if (categoryId) builder.andWhere('product.category_id = :categoryId', { categoryId });
    if (cursor) {
      builder.andWhere(cursorPredicate('product'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async createProduct(input: CreateProductDto) {
    await this.findActiveCategory(input.categoryId);
    return this.products.save(this.products.create({
      categoryId: input.categoryId,
      name: input.name.trim(),
      description: this.normalizeText(input.description),
      brand: this.normalizeText(input.brand),
      safetyInstructions: this.normalizeText(input.safetyInstructions),
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  }

  async updateProduct(productId: string, input: UpdateProductDto) {
    const product = await this.products.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
    if (input.categoryId !== undefined) {
      await this.findActiveCategory(input.categoryId);
      product.categoryId = input.categoryId;
    }
    if (input.name !== undefined) product.name = input.name.trim();
    if (input.description !== undefined) product.description = this.normalizeText(input.description);
    if (input.brand !== undefined) product.brand = this.normalizeText(input.brand);
    if (input.safetyInstructions !== undefined) {
      product.safetyInstructions = this.normalizeText(input.safetyInstructions);
    }
    if (input.isActive !== undefined) product.isActive = input.isActive;
    product.updatedAt = new Date();
    return this.products.save(product);
  }

  async listAllVariants(productId: string, query: CursorQueryDto) {
    await this.findProduct(productId);
    const cursor = parseCursor(query.cursor);
    const builder = this.variants.createQueryBuilder('variant')
      .where('variant.product_id = :productId', { productId })
      .orderBy('variant.createdAt', 'DESC')
      .addOrderBy('variant.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('variant'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async createVariant(productId: string, input: CreateVariantDto) {
    const product = await this.findProduct(productId);
    if (!product.isActive) throw new ConflictException('PRODUCT_INACTIVE');
    const sku = this.normalizeSku(input.sku);
    if (sku) await this.assertSkuAvailable(sku);
    return this.saveVariant(this.variants.create({
      productId,
      name: input.name.trim(),
      sku,
      specifications: input.specifications ?? null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  }

  async updateVariant(variantId: string, input: UpdateVariantDto) {
    const variant = await this.variants.findOne({ where: { id: variantId } });
    if (!variant) throw new NotFoundException('VARIANT_NOT_FOUND');
    if (input.name !== undefined) variant.name = input.name.trim();
    if (input.sku !== undefined) {
      const sku = this.normalizeSku(input.sku);
      if (sku && sku !== variant.sku) await this.assertSkuAvailable(sku);
      variant.sku = sku;
    }
    if (input.specifications !== undefined) variant.specifications = input.specifications;
    if (input.isActive !== undefined) variant.isActive = input.isActive;
    variant.updatedAt = new Date();
    return this.saveVariant(variant);
  }

  private async findActiveCategory(categoryId: string): Promise<CategoryEntity> {
    const category = await this.categories.findOne({
      where: { id: categoryId, isActive: true },
    });
    if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');
    return category;
  }

  private async findProduct(productId: string): Promise<ProductEntity> {
    const product = await this.products.findOne({ where: { id: productId } });
    if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
    return product;
  }

  private async assertSkuAvailable(sku: string): Promise<void> {
    const duplicate = await this.variants.findOne({ where: { sku } });
    if (duplicate) throw new ConflictException('VARIANT_SKU_ALREADY_EXISTS');
  }

  private normalizeText(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private normalizeSku(value?: string | null): string | null {
    return this.normalizeText(value);
  }

  private async saveVariant(variant: ProductVariantEntity): Promise<ProductVariantEntity> {
    try {
      return await this.variants.save(variant);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('VARIANT_SKU_ALREADY_EXISTS');
      }
      throw error;
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { code?: string; driverError?: { code?: string } };
    return candidate.code === '23505' || candidate.driverError?.code === '23505';
  }
}
