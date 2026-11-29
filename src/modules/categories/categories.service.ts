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
import {
  CategoryEntity,
  CategoryRequestEntity,
  CategoryRequestStatus,
} from './entities/categories.entities';
import {
  CreateCategoryDto,
  CreateCategoryRequestDto,
  ReviewCategoryRequestDto,
  UpdateCategoryDto,
} from './dto/category.dto';

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
    @InjectRepository(CategoryRequestEntity) private readonly requests: Repository<CategoryRequestEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async listCategories(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.categories.createQueryBuilder('category')
      .where('category.is_active = true')
      .orderBy('category.createdAt', 'DESC')
      .addOrderBy('category.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('category'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async listAllCategories(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.categories.createQueryBuilder('category')
      .orderBy('category.createdAt', 'DESC')
      .addOrderBy('category.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.where(cursorPredicate('category'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async createCategory(input: CreateCategoryDto) {
    const name = input.name.trim();
    const slug = this.slugify(name);
    await this.assertSlugAvailable(slug);
    return this.saveCategory(this.categories.create({
      parentId: null,
      name,
      slug,
      description: this.normalizeDescription(input.description),
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
  }

  async updateCategory(categoryId: string, input: UpdateCategoryDto) {
    const category = await this.categories.findOne({ where: { id: categoryId } });
    if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');

    if (input.name !== undefined) {
      const name = input.name.trim();
      const slug = this.slugify(name);
      if (slug !== category.slug) await this.assertSlugAvailable(slug);
      category.name = name;
      category.slug = slug;
    }
    if (input.description !== undefined) {
      category.description = this.normalizeDescription(input.description);
    }
    if (input.isActive !== undefined) category.isActive = input.isActive;
    category.updatedAt = new Date();
    return this.saveCategory(category);
  }

  async getCategory(categoryId: string) {
    const category = await this.categories.findOne({
      where: { id: categoryId, isActive: true },
    });
    if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');
    return category;
  }

  async createRequest(userId: string, input: CreateCategoryRequestDto) {
    const name = input.name.trim();
    const existingCategory = await this.categories.createQueryBuilder('category')
      .where('category.is_active = true')
      .andWhere('lower(category.name) = lower(:name)', { name })
      .getOne();
    if (existingCategory) throw new ConflictException('CATEGORY_ALREADY_EXISTS');
    const pending = await this.requests.createQueryBuilder('request')
      .where('request.requested_by = :userId', { userId })
      .andWhere('lower(request.name) = lower(:name)', { name })
      .andWhere('request.status = :status', { status: 'PENDING' })
      .getOne();
    if (pending) throw new ConflictException('CATEGORY_REQUEST_ALREADY_PENDING');

    return this.requests.save(this.requests.create({
      requestedBy: userId,
      reviewedBy: null,
      name,
      description: input.description?.trim() ?? null,
      status: 'PENDING',
      rejectionReason: null,
      approvedCategoryId: null,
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
    input: ReviewCategoryRequestDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const requestRepository = manager.getRepository(CategoryRequestEntity);
      const request = await requestRepository.findOne({
        where: { id: requestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('CATEGORY_REQUEST_NOT_FOUND');
      if (request.status !== 'PENDING') throw new ConflictException('CATEGORY_REQUEST_ALREADY_REVIEWED');

      request.reviewedBy = adminUserId;
      request.reviewedAt = new Date();
      request.status = input.status as CategoryRequestStatus;
      if (input.status === 'REJECTED') {
        request.rejectionReason = input.rejectionReason?.trim() ?? null;
      } else {
        const slug = this.slugify(request.name);
        const duplicate = await manager.getRepository(CategoryEntity).findOne({
          where: { slug },
        });
        if (duplicate) throw new ConflictException('CATEGORY_SLUG_ALREADY_EXISTS');
        const categoryRepository = manager.getRepository(CategoryEntity);
        const category = await categoryRepository.save(categoryRepository.create({
          parentId: null,
          name: request.name,
          slug,
          description: request.description,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        }));
        request.approvedCategoryId = category.id;
        request.rejectionReason = null;
      }
      return requestRepository.save(request);
    });
  }

  private async assertSlugAvailable(slug: string): Promise<void> {
    const duplicate = await this.categories.findOne({ where: { slug } });
    if (duplicate) throw new ConflictException('CATEGORY_SLUG_ALREADY_EXISTS');
  }

  private normalizeDescription(description?: string): string | null {
    const value = description?.trim();
    return value ? value : null;
  }

  private async saveCategory(category: CategoryEntity): Promise<CategoryEntity> {
    try {
      return await this.categories.save(category);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('CATEGORY_SLUG_ALREADY_EXISTS');
      }
      throw error;
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { code?: string; driverError?: { code?: string } };
    return candidate.code === '23505' || candidate.driverError?.code === '23505';
  }

  private slugify(name: string): string {
    const slug = name
      .normalize('NFKC')
      .trim()
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '');
    if (!slug) throw new ConflictException('CATEGORY_NAME_CANNOT_FORM_SLUG');
    return slug;
  }
}
