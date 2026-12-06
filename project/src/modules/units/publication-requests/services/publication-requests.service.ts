import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { ActivityLogsService } from '../../../activity-logs/services/activity-logs.service';
import {
  cursorPage,
  cursorPredicate,
  parseCursor,
} from '../../../../common/pagination/cursor-pagination';
import { CategoryEntity } from '../../../categories/entities/categories.entities';
import { MediaEntity } from '../../../media/entities/media.entity';
import { ProductEntity, ProductVariantEntity } from '../../../products/entities/products.entities';
import {
  CategoryDecisionDto,
  CreatePublicationRequestDto,
  ListPublicationRequestsQueryDto,
  ProductDecisionDto,
  ReviewPublicationRequestDto,
  VariantDecisionDto,
} from '../dto/publication-request.dto';
import {
  PublicationRequestEntity,
  PublicationRequestMediaEntity,
  PublicationRequestStatus,
} from '../../entities/publication-request.entity';
import { UnitEntity, UnitMediaEntity } from '../../entities/units.entities';

type PublicationRequestView = PublicationRequestEntity & { mediaIds: string[] };

@Injectable()
export class PublicationRequestsService {
  constructor(
    @InjectRepository(PublicationRequestEntity)
    private readonly requests: Repository<PublicationRequestEntity>,
    @InjectRepository(PublicationRequestMediaEntity)
    private readonly requestMedia: Repository<PublicationRequestMediaEntity>,
    private readonly dataSource: DataSource,
    @Optional() private readonly activity?: ActivityLogsService,
  ) {}

  async create(userId: string, input: CreatePublicationRequestDto): Promise<PublicationRequestView> {
    const mediaIds = this.uniqueMediaIds(input.mediaIds);
    return this.dataSource.transaction(async (manager) => {
      await this.assertOwnedMedia(manager, userId, mediaIds);
      const requests = manager.getRepository(PublicationRequestEntity);
      const now = new Date();
      const request = await requests.save(requests.create({
        requestedBy: userId,
        title: input.title.trim(),
        description: this.normalizeText(input.description),
        conditionGrade: input.conditionGrade ?? null,
        specifications: input.specifications ?? null,
        rentalPrice: input.rentalPrice.toFixed(2),
        status: 'PENDING',
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
        unitId: null,
        createdAt: now,
        updatedAt: now,
      }));
      await this.saveRequestMedia(manager, request.id, mediaIds);
      return { ...request, mediaIds };
    });
  }

  async listOwn(userId: string, query: ListPublicationRequestsQueryDto) {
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
    return {
      items: await this.withMedia(page.items),
      nextCursor: page.nextCursor,
    };
  }

  async getOwn(userId: string, requestId: string): Promise<PublicationRequestView> {
    const request = await this.requests.findOne({ where: { id: requestId } });
    if (!request || request.requestedBy !== userId) throw new ForbiddenException('FORBIDDEN');
    const [view] = await this.withMedia([request]);
    return view;
  }

  async list(query: ListPublicationRequestsQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.requests.createQueryBuilder('request')
      .orderBy('request.createdAt', 'DESC')
      .addOrderBy('request.id', 'DESC')
      .take(query.pageSize + 1);
    if (query.status) builder.andWhere('request.status = :status', { status: query.status });
    if (cursor) {
      builder.andWhere(cursorPredicate('request'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: await this.withMedia(page.items),
      nextCursor: page.nextCursor,
    };
  }

  async get(requestId: string): Promise<PublicationRequestView> {
    const request = await this.requests.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException('PUBLICATION_REQUEST_NOT_FOUND');
    const [view] = await this.withMedia([request]);
    return view;
  }

  async review(
    adminUserId: string,
    requestId: string,
    input: ReviewPublicationRequestDto,
  ): Promise<PublicationRequestView> {
    return this.dataSource.transaction(async (manager) => {
      const requests = manager.getRepository(PublicationRequestEntity);
      const request = await requests.findOne({
        where: { id: requestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('PUBLICATION_REQUEST_NOT_FOUND');
      if (request.status !== 'PENDING') {
        throw new ConflictException('PUBLICATION_REQUEST_ALREADY_REVIEWED');
      }

      const now = new Date();
      request.reviewedBy = adminUserId;
      request.reviewedAt = now;
      request.updatedAt = now;
      request.status = input.status as PublicationRequestStatus;
      if (input.status === 'REJECTED') {
        request.rejectionReason = input.rejectionReason?.trim() ?? null;
        const saved = await requests.save(request);
        const mediaIds = await this.mediaIdsFor(manager, request.id);
        await this.recordReview(manager, adminUserId, saved.id, 'PUBLICATION_REJECTED');
        return { ...saved, mediaIds };
      }

      const category = await this.resolveCategory(manager, input.category!);
      const product = await this.resolveProduct(manager, category.id, input.product!);
      const variant = await this.resolveVariant(manager, product.id, input.variant!);
      const unit = await this.createApprovedUnit(manager, request, variant.id, adminUserId, now);
      await this.copyMediaToUnit(manager, request.id, unit.id);
      request.unitId = unit.id;
      request.rejectionReason = null;
      const saved = await requests.save(request);
      const mediaIds = await this.mediaIdsFor(manager, request.id);
      await this.recordReview(manager, adminUserId, saved.id, 'PUBLICATION_APPROVED');
      return { ...saved, mediaIds };
    });
  }

  private async recordReview(manager: EntityManager, actorId: string, requestId: string, action: string) {
    if (!this.activity) return;
    await this.activity.record(manager, {
      actorId, action, entityType: 'publication_request', entityId: requestId,
    });
  }

  private async resolveCategory(
    manager: EntityManager,
    decision: CategoryDecisionDto,
  ): Promise<CategoryEntity> {
    const categories = manager.getRepository(CategoryEntity);
    this.assertExclusiveDecision(decision.id, [decision.name, decision.description]);
    if (decision.id) {
      const category = await categories.findOne({
        where: { id: decision.id, isActive: true },
      });
      if (!category) throw new NotFoundException('CATEGORY_NOT_FOUND');
      return category;
    }

    const name = decision.name!.trim();
    const slug = this.slugify(name);
    const duplicate = await categories.findOne({ where: { slug } });
    if (duplicate) throw new ConflictException('CATEGORY_SLUG_ALREADY_EXISTS');
    const now = new Date();
    try {
      return await categories.save(categories.create({
        parentId: null,
        name,
        slug,
        description: this.normalizeText(decision.description),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }));
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException('CATEGORY_SLUG_ALREADY_EXISTS');
      throw error;
    }
  }

  private async resolveProduct(
    manager: EntityManager,
    categoryId: string,
    decision: ProductDecisionDto,
  ): Promise<ProductEntity> {
    const products = manager.getRepository(ProductEntity);
    this.assertExclusiveDecision(decision.id, [
      decision.name,
      decision.description,
      decision.brand,
      decision.safetyInstructions,
    ]);
    if (decision.id) {
      const product = await products.findOne({ where: { id: decision.id } });
      if (!product) throw new NotFoundException('PRODUCT_NOT_FOUND');
      if (!product.isActive) throw new ConflictException('PRODUCT_INACTIVE');
      if (product.categoryId !== categoryId) throw new ConflictException('PRODUCT_CATEGORY_MISMATCH');
      return product;
    }

    const now = new Date();
    return products.save(products.create({
      categoryId,
      name: decision.name!.trim(),
      description: this.normalizeText(decision.description),
      brand: this.normalizeText(decision.brand),
      safetyInstructions: this.normalizeText(decision.safetyInstructions),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    }));
  }

  private async resolveVariant(
    manager: EntityManager,
    productId: string,
    decision: VariantDecisionDto,
  ): Promise<ProductVariantEntity> {
    const variants = manager.getRepository(ProductVariantEntity);
    this.assertExclusiveDecision(decision.id, [decision.name, decision.sku, decision.specifications]);
    if (decision.id) {
      const variant = await variants.findOne({ where: { id: decision.id } });
      if (!variant || !variant.isActive) throw new NotFoundException('PRODUCT_VARIANT_NOT_FOUND');
      if (variant.productId !== productId) throw new ConflictException('VARIANT_PRODUCT_MISMATCH');
      return variant;
    }

    const sku = this.normalizeText(decision.sku);
    if (sku) {
      const duplicate = await variants.findOne({ where: { sku } });
      if (duplicate) throw new ConflictException('VARIANT_SKU_ALREADY_EXISTS');
    }
    const now = new Date();
    try {
      return await variants.save(variants.create({
        productId,
        name: decision.name!.trim(),
        sku,
        specifications: decision.specifications ?? null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }));
    } catch (error) {
      if (this.isUniqueViolation(error)) throw new ConflictException('VARIANT_SKU_ALREADY_EXISTS');
      throw error;
    }
  }

  private async createApprovedUnit(
    manager: EntityManager,
    request: PublicationRequestEntity,
    variantId: string,
    adminUserId: string,
    now: Date,
  ): Promise<UnitEntity> {
    const units = manager.getRepository(UnitEntity);
    return units.save(units.create({
      ownerUserId: request.requestedBy,
      ownershipType: 'PROVIDER_OWNED',
      variantId,
      title: request.title,
      description: request.description,
      rentalPrice: request.rentalPrice,
      approvalStatus: 'APPROVED',
      conditionGrade: request.conditionGrade,
      operationalStatus: 'ACTIVE',
      rejectionReason: null,
      reviewedBy: adminUserId,
      reviewedAt: now,
      shipmentStatus: 'PENDING_SHIPMENT',
      companyReceivedAt: null,
      companyReceivedBy: null,
      shipmentUpdatedBy: adminUserId,
      shipmentUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
    }));
  }

  private assertExclusiveDecision(id: string | undefined, createFields: unknown[]): void {
    const hasCreateField = createFields.some((field) => field !== undefined);
    if (id && hasCreateField) throw new UnprocessableEntityException('AMBIGUOUS_CATALOG_DECISION');
    if (!id && !hasCreateField) throw new UnprocessableEntityException('CATALOG_DECISION_REQUIRED');
  }

  private async assertOwnedMedia(
    manager: EntityManager,
    userId: string,
    mediaIds: string[],
  ): Promise<void> {
    if (!mediaIds.length) return;
    const found = await manager.getRepository(MediaEntity).find({ where: { id: In(mediaIds) } });
    if (found.length !== mediaIds.length) throw new NotFoundException('MEDIA_NOT_FOUND');
    if (found.some((item) => item.uploadedBy !== userId)) {
      throw new ForbiddenException('MEDIA_NOT_OWNED');
    }
  }

  private async saveRequestMedia(
    manager: EntityManager,
    requestId: string,
    mediaIds: string[],
  ): Promise<void> {
    if (!mediaIds.length) return;
    const media = manager.getRepository(PublicationRequestMediaEntity);
    await media.save(mediaIds.map((mediaId, sortOrder) => media.create({
      requestId,
      mediaId,
      sortOrder,
    })));
  }

  private async copyMediaToUnit(
    manager: EntityManager,
    requestId: string,
    unitId: string,
  ): Promise<void> {
    const links = await this.mediaIdsFor(manager, requestId);
    if (!links.length) return;
    const unitMedia = manager.getRepository(UnitMediaEntity);
    await unitMedia.save(links.map((mediaId, sortOrder) => unitMedia.create({
      unitId,
      mediaId,
      sortOrder,
    })));
  }

  private async mediaIdsFor(manager: EntityManager, requestId: string): Promise<string[]> {
    const links = await manager.getRepository(PublicationRequestMediaEntity).find({
      where: { requestId },
      order: { sortOrder: 'ASC', mediaId: 'ASC' },
    });
    return links.map((link) => link.mediaId);
  }

  private async withMedia(requests: PublicationRequestEntity[]): Promise<PublicationRequestView[]> {
    if (!requests.length) return [];
    const links = await this.requestMedia.find({
      where: { requestId: In(requests.map((request) => request.id)) },
      order: { sortOrder: 'ASC', mediaId: 'ASC' },
    });
    const mediaByRequest = new Map<string, string[]>();
    for (const link of links) {
      const mediaIds = mediaByRequest.get(link.requestId) ?? [];
      mediaIds.push(link.mediaId);
      mediaByRequest.set(link.requestId, mediaIds);
    }
    return requests.map((request) => ({
      ...request,
      mediaIds: mediaByRequest.get(request.id) ?? [],
    }));
  }

  private uniqueMediaIds(mediaIds?: string[]): string[] {
    if (!mediaIds?.length) return [];
    if (new Set(mediaIds).size !== mediaIds.length) {
      throw new UnprocessableEntityException('DUPLICATE_MEDIA_ID');
    }
    return mediaIds;
  }

  private normalizeText(value?: string | null): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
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

  private isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { code?: string; driverError?: { code?: string } };
    return candidate.code === '23505' || candidate.driverError?.code === '23505';
  }
}
