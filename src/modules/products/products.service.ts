import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  cursorPage,
  cursorPredicate,
  CursorQueryDto,
  parseCursor,
} from '../../common/pagination/cursor-pagination';
import { CategoryEntity } from '../categories/entities/categories.entities';
import {
  ProductEntity,
  ProductVariantEntity,
} from './entities/products.entities';
import { ProductRequestEntity, ProductRequestStatus } from './entities/product-request.entity';
import {
  CreateProductDto,
  CreateProductRequestDto,
  CreateVariantDto,
  ReviewProductRequestDto,
  UpdateProductDto,
  UpdateVariantDto,
} from './dto/product.dto';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(ProductEntity) private readonly products: Repository<ProductEntity>,
    @InjectRepository(ProductVariantEntity) private readonly variants: Repository<ProductVariantEntity>,
    @InjectRepository(ProductRequestEntity) private readonly requests: Repository<ProductRequestEntity>,
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
    private readonly dataSource: DataSource,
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

  async createRequest(userId: string, input: CreateProductRequestDto) {
    const category = await this.categories.findOne({
      where: { id: input.categoryId, isActive: true },
    });
    if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');
    const existing = await this.requests.createQueryBuilder('request')
      .where('request.requested_by = :userId', { userId })
      .andWhere('request.category_id = :categoryId', { categoryId: input.categoryId })
      .andWhere('lower(request.name) = lower(:name)', { name: input.name })
      .andWhere('request.status = :status', { status: 'PENDING' })
      .getOne();
    if (existing) throw new ConflictException('PRODUCT_REQUEST_ALREADY_PENDING');

    return this.requests.save(this.requests.create({
      requestedBy: userId,
      reviewedBy: null,
      categoryId: input.categoryId,
      name: input.name.trim(),
      description: input.description?.trim() ?? null,
      brand: input.brand?.trim() ?? null,
      safetyInstructions: input.safetyInstructions?.trim() ?? null,
      variantName: input.variantName.trim(),
      specifications: input.specifications ?? null,
      status: 'PENDING',
      rejectionReason: null,
      approvedProductId: null,
      approvedVariantId: null,
      reviewedAt: null,
      createdAt: new Date(),
    }));
  }

  async listOwnRequests(userId: string, query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.requests.createQueryBuilder('request')
      .where('request.requested_by = :userId', { userId })
      .orderBy('request.createdAt', 'DESC')
      .addOrderBy('request.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('request'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async getOwnRequest(userId: string, requestId: string) {
    const request = await this.requests.findOne({ where: { id: requestId } });
    if (!request || request.requestedBy !== userId) throw new ForbiddenException('FORBIDDEN');
    return request;
  }

  async listPendingRequests(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.requests.createQueryBuilder('request')
      .where('request.status = :status', { status: 'PENDING' })
      .orderBy('request.createdAt', 'DESC')
      .addOrderBy('request.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('request'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async reviewRequest(
    adminUserId: string,
    requestId: string,
    input: ReviewProductRequestDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const requestRepository = manager.getRepository(ProductRequestEntity);
      const request = await requestRepository.findOne({
        where: { id: requestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('PRODUCT_REQUEST_NOT_FOUND');
      if (request.status !== 'PENDING') throw new ConflictException('PRODUCT_REQUEST_ALREADY_REVIEWED');

      request.reviewedBy = adminUserId;
      request.reviewedAt = new Date();
      request.status = input.status as ProductRequestStatus;
      if (input.status === 'REJECTED') {
        request.rejectionReason = input.rejectionReason?.trim() ?? null;
      } else {
        const productRepository = manager.getRepository(ProductEntity);
        const variantRepository = manager.getRepository(ProductVariantEntity);
        const product = await productRepository.save(productRepository.create({
          categoryId: request.categoryId,
          name: request.name,
          description: request.description,
          brand: request.brand,
          safetyInstructions: request.safetyInstructions,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        }));
        const variant = await variantRepository.save(variantRepository.create({
          productId: product.id,
          name: request.variantName,
          sku: null,
          specifications: request.specifications,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        }));
        request.approvedProductId = product.id;
        request.approvedVariantId = variant.id;
        request.rejectionReason = null;
      }
      return requestRepository.save(request);
    });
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
