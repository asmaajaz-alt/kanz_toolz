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
import { CategoryEntity } from '../entities/categories.entities';
import { CreateCategoryDto, UpdateCategoryDto } from '../dto/category.dto';

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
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
