import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  cursorPage,
  cursorPredicate,
  CursorQueryDto,
  parseCursor,
} from '../../../../common/pagination/cursor-pagination';
import { CategoryEntity } from '../../../categories/entities/categories.entities';
import {
  ProductEntity,
  ProductVariantEntity,
} from '../../../products/entities/products.entities';
import { MediaEntity } from '../../../media/entities/media.entity';
import {
  PriceReviewRequestEntity,
  UnitEntity,
  UnitMediaEntity,
  UnitPriceHistoryEntity,
} from '../../entities/units.entities';
import {
  CreateCompanyUnitDto,
  CreateUnitDto,
  ReplaceUnitMediaDto,
  RequestUnitPriceDto,
  ReviewUnitDto,
  ReviewUnitPriceDto,
  UpdateUnitDto,
} from '../dto/unit.dto';

@Injectable()
export class UnitsService {
  constructor(
    @InjectRepository(UnitEntity) private readonly units: Repository<UnitEntity>,
    @InjectRepository(ProductVariantEntity) private readonly variants: Repository<ProductVariantEntity>,
    @InjectRepository(ProductEntity) private readonly products: Repository<ProductEntity>,
    @InjectRepository(CategoryEntity) private readonly categories: Repository<CategoryEntity>,
    @InjectRepository(PriceReviewRequestEntity) private readonly priceRequests: Repository<PriceReviewRequestEntity>,
    @InjectRepository(UnitMediaEntity) private readonly unitMedia: Repository<UnitMediaEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async listAvailable(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.units.createQueryBuilder('unit')
      .innerJoin(ProductVariantEntity, 'variant', 'variant.id = unit.variant_id')
      .innerJoin(ProductEntity, 'product', 'product.id = variant.product_id')
      .innerJoin(CategoryEntity, 'category', 'category.id = product.category_id')
      .where('unit.approval_status = :approval', { approval: 'APPROVED' })
      .andWhere('unit.operational_status = :operational', { operational: 'ACTIVE' })
      .andWhere('unit.shipment_status = :shipment', { shipment: 'RECEIVED' })
      .andWhere('variant.is_active = true')
      .andWhere('product.is_active = true')
      .andWhere('category.is_active = true')
      .orderBy('unit.createdAt', 'DESC')
      .addOrderBy('unit.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('unit'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: (await this.attachCatalogDetails(page.items)).map((unit) => this.publicUnit(unit)),
      nextCursor: page.nextCursor,
    };
  }

  async getById(userId: string, unitId: string) {
    const unit = await this.units.findOne({ where: { id: unitId } });
    if (!unit) throw new NotFoundException('UNIT_NOT_FOUND');
    if (unit.ownerUserId !== userId && (
      unit.approvalStatus !== 'APPROVED' ||
      unit.operationalStatus !== 'ACTIVE' ||
      unit.shipmentStatus !== 'RECEIVED'
    )) {
      throw new NotFoundException('UNIT_NOT_FOUND');
    }
    const details = await this.attachCatalogDetails([unit]);
    return unit.ownerUserId === userId ? details[0] : this.publicUnit(details[0]);
  }

  async listMine(userId: string, query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.units.createQueryBuilder('unit')
      .where('unit.owner_user_id = :userId', { userId })
      .orderBy('unit.createdAt', 'DESC')
      .addOrderBy('unit.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('unit'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: await this.attachCatalogDetails(page.items),
      nextCursor: page.nextCursor,
    };
  }

  async create(userId: string, input: CreateUnitDto) {
    await this.ensureVariantAvailable(input.variantId);
    const unit = await this.units.save(this.units.create({
      ownerUserId: userId,
      ownershipType: 'PROVIDER_OWNED',
      variantId: input.variantId,
      title: input.title.trim(),
      description: input.description?.trim() ?? null,
      rentalPrice: input.rentalPrice.toFixed(2),
      approvalStatus: 'PENDING_REVIEW',
      conditionGrade: input.conditionGrade ?? null,
      operationalStatus: 'ACTIVE',
      rejectionReason: null,
      reviewedBy: null,
      reviewedAt: null,
      shipmentStatus: 'NOT_APPROVED',
      companyReceivedAt: null,
      companyReceivedBy: null,
      shipmentUpdatedBy: null,
      shipmentUpdatedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    return this.attachCatalogDetails([unit]).then((items) => items[0]);
  }

  async createCompanyUnit(adminUserId: string, input: CreateCompanyUnitDto) {
    const mediaIds = this.uniqueMediaIds(input.mediaIds);
    await this.ensureVariantAvailable(input.variantId);
    const unit = await this.dataSource.transaction(async (manager) => {
      await this.assertOwnedMedia(manager, adminUserId, mediaIds);
      const now = new Date();
      const units = manager.getRepository(UnitEntity);
      const saved = await units.save(units.create({
        ownerUserId: null,
        ownershipType: 'COMPANY_OWNED',
        variantId: input.variantId,
        title: input.title.trim(),
        description: input.description?.trim() ?? null,
        rentalPrice: input.rentalPrice.toFixed(2),
        approvalStatus: 'APPROVED',
        conditionGrade: input.conditionGrade ?? null,
        operationalStatus: 'ACTIVE',
        rejectionReason: null,
        reviewedBy: adminUserId,
        reviewedAt: now,
        shipmentStatus: 'RECEIVED',
        companyReceivedAt: now,
        companyReceivedBy: adminUserId,
        shipmentUpdatedBy: adminUserId,
        shipmentUpdatedAt: now,
        createdAt: now,
        updatedAt: now,
      }));
      await this.replaceUnitMedia(manager, saved.id, mediaIds);
      return saved;
    });
    return this.attachCatalogDetails([unit]).then((items) => items[0]);
  }

  async replaceCompanyMedia(adminUserId: string, unitId: string, input: ReplaceUnitMediaDto) {
    const mediaIds = this.uniqueMediaIds(input.mediaIds);
    const unit = await this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const saved = await units.findOne({
        where: { id: unitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!saved) throw new NotFoundException('UNIT_NOT_FOUND');
      if (saved.ownershipType !== 'COMPANY_OWNED') throw new ConflictException('UNIT_NOT_COMPANY_OWNED');
      await this.assertOwnedMedia(manager, adminUserId, mediaIds);
      await this.replaceUnitMedia(manager, saved.id, mediaIds);
      return saved;
    });
    return this.attachCatalogDetails([unit]).then((items) => items[0]);
  }

  async update(userId: string, unitId: string, input: UpdateUnitDto) {
    return this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const unit = await this.findOwnedUnit(userId, unitId, units, true);
      if (unit.operationalStatus === 'RETIRED') throw new ConflictException('UNIT_RETIRED');
      if (unit.companyReceivedAt) throw new ConflictException('UNIT_IN_COMPANY_CUSTODY');
      if (Object.keys(input).length === 0) throw new UnprocessableEntityException('EMPTY_UNIT_UPDATE');
      if (input.title !== undefined) unit.title = input.title.trim();
      if (input.description !== undefined) unit.description = input.description.trim();
      if (input.conditionGrade !== undefined) unit.conditionGrade = input.conditionGrade;
      unit.approvalStatus = 'PENDING_REVIEW';
      unit.rejectionReason = null;
      unit.reviewedBy = null;
      unit.reviewedAt = null;
      unit.shipmentStatus = 'NOT_APPROVED';
      unit.shipmentUpdatedBy = null;
      unit.shipmentUpdatedAt = null;
      unit.updatedAt = new Date();
      return units.save(unit);
    });
  }

  async retire(userId: string, unitId: string): Promise<{ retired: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const unit = await this.findOwnedUnit(userId, unitId, units, true);
      if (unit.companyReceivedAt) throw new ConflictException('UNIT_IN_COMPANY_CUSTODY');
      if (unit.operationalStatus === 'RETIRED') return { retired: true };
      const activeBlocks = await manager.query(
        `SELECT 1 FROM unit_blocks
         WHERE unit_id = $1 AND blocked_period && tstzrange(now(), NULL, '[)')
         LIMIT 1`,
        [unitId],
      );
      if (activeBlocks.length) throw new ConflictException('UNIT_HAS_ACTIVE_BOOKINGS');
      unit.operationalStatus = 'RETIRED';
      unit.updatedAt = new Date();
      await units.save(unit);
      return { retired: true };
    });
  }

  async requestPriceChange(userId: string, unitId: string, input: RequestUnitPriceDto) {
    return this.dataSource.transaction(async (manager) => {
      const unit = await this.findOwnedUnit(
        userId,
        unitId,
        manager.getRepository(UnitEntity),
        true,
      );
      if (unit.companyReceivedAt) throw new ConflictException('UNIT_IN_COMPANY_CUSTODY');
      if (unit.operationalStatus === 'RETIRED') throw new ConflictException('UNIT_RETIRED');
      if (unit.approvalStatus !== 'APPROVED') throw new ConflictException('UNIT_NOT_APPROVED');
      const requestedPrice = input.requestedPrice.toFixed(2);
      if (requestedPrice === unit.rentalPrice) throw new UnprocessableEntityException('PRICE_UNCHANGED');
      const priceRequests = manager.getRepository(PriceReviewRequestEntity);
      const existing = await priceRequests.findOne({
        where: { unitId, status: 'PENDING_REVIEW' },
      });
      if (existing) throw new ConflictException('PRICE_REVIEW_ALREADY_PENDING');
      return priceRequests.save(priceRequests.create({
        unitId,
        requestedBy: userId,
        reviewedBy: null,
        currentPrice: unit.rentalPrice,
        requestedPrice,
        status: 'PENDING_REVIEW',
        rejectionReason: null,
        reviewedAt: null,
        createdAt: new Date(),
      }));
    });
  }

  async listPending(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.units.createQueryBuilder('unit')
      .where('unit.approval_status = :status', { status: 'PENDING_REVIEW' })
      .orderBy('unit.createdAt', 'DESC')
      .addOrderBy('unit.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('unit'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return {
      items: await this.attachCatalogDetails(page.items),
      nextCursor: page.nextCursor,
    };
  }

  async reviewListing(adminUserId: string, unitId: string, input: ReviewUnitDto) {
    return this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const unit = await units.findOne({
        where: { id: unitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('UNIT_NOT_FOUND');
      if (unit.approvalStatus !== 'PENDING_REVIEW') throw new ConflictException('UNIT_NOT_PENDING_REVIEW');
      await this.ensureVariantAvailable(unit.variantId);
      const now = new Date();
      unit.approvalStatus = input.status;
      unit.rejectionReason = input.status === 'REJECTED'
        ? input.rejectionReason?.trim() ?? null
        : null;
      unit.reviewedBy = adminUserId;
      unit.reviewedAt = now;
      unit.shipmentStatus = input.status === 'APPROVED' ? 'PENDING_SHIPMENT' : 'NOT_APPROVED';
      unit.shipmentUpdatedBy = adminUserId;
      unit.shipmentUpdatedAt = now;
      unit.updatedAt = now;
      return units.save(unit);
    });
  }

  async markInTransit(adminUserId: string, unitId: string) {
    return this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const unit = await units.findOne({
        where: { id: unitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('UNIT_NOT_FOUND');
      if (unit.approvalStatus !== 'APPROVED') {
        throw new ConflictException('UNIT_NOT_APPROVED');
      }
      if (unit.shipmentStatus !== 'PENDING_SHIPMENT') {
        throw new ConflictException('INVALID_SHIPMENT_STATUS');
      }
      unit.shipmentStatus = 'IN_TRANSIT';
      unit.shipmentUpdatedBy = adminUserId;
      unit.shipmentUpdatedAt = new Date();
      unit.updatedAt = new Date();
      return units.save(unit);
    });
  }

  async receiveUnit(adminUserId: string, unitId: string) {
    return this.dataSource.transaction(async (manager) => {
      const units = manager.getRepository(UnitEntity);
      const unit = await units.findOne({
        where: { id: unitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('UNIT_NOT_FOUND');
      if (unit.approvalStatus !== 'APPROVED') {
        throw new ConflictException('UNIT_NOT_APPROVED');
      }
      if (unit.operationalStatus === 'RETIRED') {
        throw new ConflictException('UNIT_RETIRED');
      }
      if (unit.companyReceivedAt) throw new ConflictException('UNIT_ALREADY_RECEIVED');
      if (!['PENDING_SHIPMENT', 'IN_TRANSIT'].includes(unit.shipmentStatus)) {
        throw new ConflictException('INVALID_SHIPMENT_STATUS');
      }
      const now = new Date();
      unit.shipmentStatus = 'RECEIVED';
      unit.companyReceivedAt = now;
      unit.companyReceivedBy = adminUserId;
      unit.shipmentUpdatedBy = adminUserId;
      unit.shipmentUpdatedAt = now;
      unit.updatedAt = now;
      return units.save(unit);
    });
  }

  async listPendingPriceRequests(query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.priceRequests.createQueryBuilder('request')
      .where('request.status = :status', { status: 'PENDING_REVIEW' })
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

  async reviewPriceRequest(
    adminUserId: string,
    requestId: string,
    input: ReviewUnitPriceDto,
  ) {
    return this.dataSource.transaction(async (manager) => {
      const requestRepository = manager.getRepository(PriceReviewRequestEntity);
      const request = await requestRepository.findOne({
        where: { id: requestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!request) throw new NotFoundException('PRICE_REVIEW_NOT_FOUND');
      if (request.status !== 'PENDING_REVIEW') throw new ConflictException('PRICE_REVIEW_ALREADY_DECIDED');
      const unitRepository = manager.getRepository(UnitEntity);
      const unit = await unitRepository.findOne({
        where: { id: request.unitId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!unit) throw new NotFoundException('UNIT_NOT_FOUND');
      request.reviewedBy = adminUserId;
      request.reviewedAt = new Date();
      request.status = input.status;
      if (input.status === 'REJECTED') {
        request.rejectionReason = input.rejectionReason?.trim() ?? null;
      } else {
        if (unit.operationalStatus === 'RETIRED') throw new ConflictException('UNIT_RETIRED');
        const now = new Date();
        const oldPrice = unit.rentalPrice;
        unit.rentalPrice = request.requestedPrice;
        unit.updatedAt = now;
        await unitRepository.save(unit);
        const history = manager.getRepository(UnitPriceHistoryEntity);
        await history.save(history.create({
          unitId: unit.id,
          oldPrice,
          newPrice: request.requestedPrice,
          changedBy: adminUserId,
          effectiveAt: now,
          createdAt: now,
        }));
        request.rejectionReason = null;
      }
      return requestRepository.save(request);
    });
  }

  private async findOwnedUnit(
    userId: string,
    unitId: string,
    repository: Repository<UnitEntity> = this.units,
    lock = false,
  ): Promise<UnitEntity> {
    const unit = await repository.findOne({
      where: { id: unitId },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!unit || unit.ownerUserId !== userId) throw new ForbiddenException('FORBIDDEN');
    return unit;
  }

  private async ensureVariantAvailable(variantId: string): Promise<void> {
    const variant = await this.variants.findOne({
      where: { id: variantId, isActive: true },
    });
    if (!variant) throw new NotFoundException('PRODUCT_VARIANT_NOT_FOUND');
    const product = await this.products.findOne({
      where: { id: variant.productId, isActive: true },
    });
    if (!product) throw new NotFoundException('PRODUCT_VARIANT_NOT_FOUND');
    const category = await this.categories.findOne({
      where: { id: product.categoryId, isActive: true },
    });
    if (!category) throw new NotFoundException('PRODUCT_VARIANT_NOT_FOUND');
  }

  private async attachCatalogDetails(units: UnitEntity[]) {
    if (!units.length) return [];
    const variantIds = [...new Set(units.map((unit) => unit.variantId))];
    const variants = await this.variants.findByIds(variantIds);
    const productIds = [...new Set(variants.map((variant) => variant.productId))];
    const products = productIds.length
      ? await this.products.findByIds(productIds)
      : [];
    const categoryIds = [...new Set(products.map((product) => product.categoryId))];
    const categories = categoryIds.length
      ? await this.categories.findByIds(categoryIds)
      : [];
    const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
    const productsById = new Map(products.map((product) => [product.id, product]));
    const categoriesById = new Map(categories.map((category) => [category.id, category]));
    const links = await this.unitMedia.find({
      where: { unitId: In(units.map((unit) => unit.id)) },
      order: { sortOrder: 'ASC', mediaId: 'ASC' },
    });
    const mediaByUnit = new Map<string, string[]>();
    for (const link of links) {
      const mediaIds = mediaByUnit.get(link.unitId) ?? [];
      mediaIds.push(link.mediaId);
      mediaByUnit.set(link.unitId, mediaIds);
    }
    return units.map((unit) => {
      const variant = variantsById.get(unit.variantId);
      const product = variant ? productsById.get(variant.productId) : undefined;
      return {
        ...unit,
        variant: variant ?? null,
        product: product
          ? {
              ...product,
              category: categoriesById.get(product.categoryId) ?? null,
            }
          : null,
        media: (mediaByUnit.get(unit.id) ?? []).map((id) => ({
          id,
          url: `/api/v1/media/${id}`,
        })),
      };
    });
  }

  private uniqueMediaIds(mediaIds?: string[]): string[] {
    if (!mediaIds?.length) return [];
    if (new Set(mediaIds).size !== mediaIds.length) {
      throw new UnprocessableEntityException('DUPLICATE_MEDIA_ID');
    }
    return mediaIds;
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

  private async replaceUnitMedia(
    manager: EntityManager,
    unitId: string,
    mediaIds: string[],
  ): Promise<void> {
    const links = manager.getRepository(UnitMediaEntity);
    await links.delete({ unitId });
    if (!mediaIds.length) return;
    await links.save(mediaIds.map((mediaId, sortOrder) => links.create({
      unitId,
      mediaId,
      sortOrder,
    })));
  }

  private publicUnit<T extends { ownerUserId: string | null; reviewedBy: string | null; rejectionReason: string | null }>(
    unit: T,
  ): Record<string, unknown> {
    const publicDetails: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(unit)) {
      if (!['ownerUserId', 'reviewedBy', 'rejectionReason'].includes(key)) {
        publicDetails[key] = value;
      }
    }
    return publicDetails;
  }
}
