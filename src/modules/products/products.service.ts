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
import { CreateProductRequestDto, ReviewProductRequestDto } from './dto/product.dto';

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
}
