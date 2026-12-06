import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  cursorPage,
  cursorPredicate,
  CursorQueryDto,
  parseCursor,
} from '../../../common/pagination/cursor-pagination';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import { ProductEntity, ProductVariantEntity } from '../../products/entities/products.entities';
import {
  CreatePackageDto,
  PackageItemInput,
  UpdatePackageDto,
  UpdatePackageItemDto,
} from '../dto/package.dto';
import { PackageEntity, PackageItemEntity } from '../entities/packages.entities';

type PackageType = 'CURATED' | 'CUSTOM';

@Injectable()
export class PackagesService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(PackageEntity) private readonly packages: Repository<PackageEntity>,
    @InjectRepository(PackageItemEntity) private readonly packageItems: Repository<PackageItemEntity>,
    @InjectRepository(ProductVariantEntity) private readonly variants: Repository<ProductVariantEntity>,
    @InjectRepository(ProductEntity) private readonly products: Repository<ProductEntity>,
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
  ) {}

  async listCurated(query: CursorQueryDto) {
    return this.list(query, 'CURATED', true);
  }

  async getCurated(packageId: string) {
    const packageRecord = await this.packages.findOne({
      where: { id: packageId, packageType: 'CURATED', isActive: true },
    });
    if (!packageRecord) throw this.missingPackage();
    return this.withItems(packageRecord);
  }

  async listManaged(query: CursorQueryDto) {
    return this.list(query, 'CURATED', false);
  }

  createCurated(userId: string, input: CreatePackageDto) {
    return this.create('CURATED', userId, input);
  }

  updateCurated(packageId: string, input: UpdatePackageDto) {
    return this.update(packageId, 'CURATED', input);
  }

  addCuratedItem(packageId: string, input: PackageItemInput) {
    return this.addItem(packageId, 'CURATED', input);
  }

  updateCuratedItem(packageId: string, itemId: string, input: UpdatePackageItemDto) {
    return this.updateItem(packageId, itemId, 'CURATED', input);
  }

  removeCuratedItem(packageId: string, itemId: string) {
    return this.removeItem(packageId, itemId, 'CURATED');
  }

  listCustom(userId: string, query: CursorQueryDto) {
    return this.list(query, 'CUSTOM', false, userId);
  }

  async getCustom(userId: string, packageId: string) {
    const packageRecord = await this.ownedCustom(userId, packageId);
    return this.withItems(packageRecord);
  }

  createCustom(userId: string, input: CreatePackageDto) {
    return this.create('CUSTOM', userId, input);
  }

  async updateCustom(userId: string, packageId: string, input: UpdatePackageDto) {
    await this.ownedCustom(userId, packageId);
    return this.update(packageId, 'CUSTOM', input, userId);
  }

  async addCustomItem(userId: string, packageId: string, input: PackageItemInput) {
    await this.ownedCustom(userId, packageId);
    return this.addItem(packageId, 'CUSTOM', input, userId);
  }

  async updateCustomItem(userId: string, packageId: string, itemId: string, input: UpdatePackageItemDto) {
    await this.ownedCustom(userId, packageId);
    return this.updateItem(packageId, itemId, 'CUSTOM', input, userId);
  }

  async removeCustomItem(userId: string, packageId: string, itemId: string) {
    await this.ownedCustom(userId, packageId);
    return this.removeItem(packageId, itemId, 'CUSTOM', userId);
  }

  private async list(query: CursorQueryDto, packageType: PackageType, activeOnly: boolean, ownerId?: string) {
    const cursor = parseCursor(query.cursor);
    const builder = this.packages.createQueryBuilder('package')
      .where('package.package_type = :packageType', { packageType })
      .orderBy('package.createdAt', 'DESC')
      .addOrderBy('package.id', 'DESC')
      .take(query.pageSize + 1);
    if (activeOnly) builder.andWhere('package.is_active = true');
    if (ownerId) builder.andWhere('package.created_by = :ownerId', { ownerId });
    if (cursor) {
      builder.andWhere(cursorPredicate('package'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: await this.withItemsMany(page.items),
      nextCursor: page.nextCursor,
    };
  }

  private async create(packageType: PackageType, userId: string, input: CreatePackageDto) {
    this.assertDistinctVariants(input.items ?? []);
    for (const item of input.items ?? []) await this.requireActiveVariant(item.variantId);
    const now = new Date();
    return this.dataSource.transaction(async (manager) => {
      const packages = manager.getRepository(PackageEntity);
      const created = await packages.save(packages.create({
        name: input.name.trim(),
        description: this.normalizeText(input.description),
        packageType,
        imageId: input.imageId ?? null,
        technicianServiceAvailable: input.technicianServiceAvailable ?? false,
        isActive: true,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      }));
      const items = manager.getRepository(PackageItemEntity);
      for (const item of input.items ?? []) {
        await items.save(items.create({
          packageId: created.id,
          variantId: item.variantId,
          quantity: item.quantity,
          notes: this.normalizeText(item.notes),
        }));
      }
      return this.withItems(created, manager.getRepository(PackageItemEntity));
    });
  }

  private async update(packageId: string, packageType: PackageType, input: UpdatePackageDto, ownerId?: string) {
    const packageRecord = await this.requirePackage(packageId, packageType, ownerId);
    if (input.name !== undefined) packageRecord.name = input.name.trim();
    if (input.description !== undefined) packageRecord.description = this.normalizeText(input.description);
    if (input.imageId !== undefined) packageRecord.imageId = input.imageId;
    if (input.technicianServiceAvailable !== undefined) {
      packageRecord.technicianServiceAvailable = input.technicianServiceAvailable;
    }
    if (input.isActive !== undefined) packageRecord.isActive = input.isActive;
    packageRecord.updatedAt = new Date();
    const saved = await this.packages.save(packageRecord);
    return this.withItems(saved);
  }

  private async addItem(packageId: string, packageType: PackageType, input: PackageItemInput, ownerId?: string) {
    await this.requirePackage(packageId, packageType, ownerId);
    await this.requireActiveVariant(input.variantId);
    await this.assertVariantAvailable(packageId, input.variantId);
    try {
      const created = await this.packageItems.save(this.packageItems.create({
        packageId,
        variantId: input.variantId,
        quantity: input.quantity,
        notes: this.normalizeText(input.notes),
      }));
      return created;
    } catch (error) {
      if (this.isUniqueViolation(error)) throw this.duplicateItem();
      throw error;
    }
  }

  private async updateItem(
    packageId: string,
    itemId: string,
    packageType: PackageType,
    input: UpdatePackageItemDto,
    ownerId?: string,
  ) {
    await this.requirePackage(packageId, packageType, ownerId);
    const item = await this.requireItem(packageId, itemId);
    if (input.variantId === undefined && input.quantity === undefined && input.notes === undefined) {
      throw new UnprocessableEntityException({
        code: 'PACKAGE_ITEM_UPDATE_EMPTY',
        message: 'At least one package item field is required',
      });
    }
    if (input.variantId !== undefined && input.variantId !== item.variantId) {
      await this.requireActiveVariant(input.variantId);
      await this.assertVariantAvailable(packageId, input.variantId, item.id);
      item.variantId = input.variantId;
    }
    if (input.quantity !== undefined) item.quantity = input.quantity;
    if (input.notes !== undefined) item.notes = this.normalizeText(input.notes ?? undefined);
    try {
      return await this.packageItems.save(item);
    } catch (error) {
      if (this.isUniqueViolation(error)) throw this.duplicateItem();
      throw error;
    }
  }

  private async removeItem(packageId: string, itemId: string, packageType: PackageType, ownerId?: string) {
    await this.requirePackage(packageId, packageType, ownerId);
    await this.requireItem(packageId, itemId);
    await this.packageItems.delete({ id: itemId, packageId });
    return { deleted: true };
  }

  private async requirePackage(packageId: string, packageType: PackageType, ownerId?: string): Promise<PackageEntity> {
    const packageRecord = await this.packages.findOne({ where: { id: packageId, packageType } });
    if (!packageRecord || (ownerId && packageRecord.createdBy !== ownerId)) throw this.missingPackage();
    return packageRecord;
  }

  private async ownedCustom(userId: string, packageId: string): Promise<PackageEntity> {
    return this.requirePackage(packageId, 'CUSTOM', userId);
  }

  private async requireItem(packageId: string, itemId: string): Promise<PackageItemEntity> {
    const item = await this.packageItems.findOne({ where: { id: itemId, packageId } });
    if (!item) {
      throw new NotFoundException({
        code: 'PACKAGE_ITEM_NOT_FOUND',
        message: 'Package item not found',
      });
    }
    return item;
  }

  private async requireActiveVariant(variantId: string): Promise<void> {
    const variant = await this.variants.findOne({ where: { id: variantId, isActive: true } });
    const product = variant
      ? await this.products.findOne({ where: { id: variant.productId, isActive: true } })
      : null;
    const category = product
      ? await this.categories.findOne({ where: { id: product.categoryId, isActive: true } })
      : null;
    if (!variant || !product || !category) {
      throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Variant not found' });
    }
  }

  private async assertVariantAvailable(packageId: string, variantId: string, exceptItemId?: string): Promise<void> {
    const existing = await this.packageItems.findOne({ where: { packageId, variantId } });
    if (existing && existing.id !== exceptItemId) throw this.duplicateItem();
  }

  private assertDistinctVariants(items: PackageItemInput[]): void {
    const variants = new Set(items.map((item) => item.variantId));
    if (variants.size !== items.length) throw this.duplicateItem();
  }

  private async withItems(packageRecord: PackageEntity, items = this.packageItems) {
    const [view] = await this.withItemsMany([packageRecord], items);
    return view;
  }

  private async withItemsMany(
    packageRecords: PackageEntity[],
    items = this.packageItems,
  ) {
    const rows = packageRecords.length
      ? await items.find({ where: { packageId: In(packageRecords.map((record) => record.id)) } })
      : [];
    return packageRecords.map((record) => ({
      ...record,
      items: rows
        .filter((item) => item.packageId === record.id)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(({ id, variantId, quantity, notes }) => ({ id, variantId, quantity, notes })),
    }));
  }

  private normalizeText(value?: string): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private missingPackage(): NotFoundException {
    return new NotFoundException({ code: 'PACKAGE_NOT_FOUND', message: 'Package not found' });
  }

  private duplicateItem(): ConflictException {
    return new ConflictException({
      code: 'PACKAGE_ITEM_ALREADY_EXISTS',
      message: 'The package already contains this variant',
    });
  }

  private isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { code?: string; driverError?: { code?: string } };
    return candidate.code === '23505' || candidate.driverError?.code === '23505';
  }
}
