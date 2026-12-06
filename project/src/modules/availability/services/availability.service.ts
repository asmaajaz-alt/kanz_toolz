import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../../cart/entities/cart.entities';
import { ProductEntity, ProductVariantEntity } from '../../products/entities/products.entities';
import { UnitEntity } from '../../units/entities/units.entities';
import { CheckAvailabilityDto } from '../dto/availability.dto';

export interface AvailabilityResult {
  unitId: string;
  available: boolean;
  code: 'UNIT_NOT_FOUND' | 'UNIT_NOT_ELIGIBLE' | 'OWNER_SELF_RENTAL' | 'UNIT_NOT_AVAILABLE' | 'INVALID_RENTAL_PERIOD' | null;
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly dataSource: DataSource) {}

  async check(userId: string, input: CheckAvailabilityDto): Promise<{
    rentalStart: Date;
    rentalEnd: Date;
    units: AvailabilityResult[];
  }> {
    const start = new Date(input.rentalStart);
    const end = new Date(input.rentalEnd);
    this.assertPeriod(start, end);
    const unitIds = [...new Set(input.unitIds)];
    if (!unitIds.length) return { rentalStart: start, rentalEnd: end, units: [] };
    const candidates = await this.dataSource.query<Array<{
      unitId: string; ownerUserId: string | null; eligible: boolean; blocked: boolean;
    }>>(
      `SELECT unit.id AS "unitId", unit.owner_user_id AS "ownerUserId",
         (unit.ownership_type IN ('PROVIDER_OWNED', 'COMPANY_OWNED')
          AND unit.approval_status = 'APPROVED'
          AND unit.operational_status = 'ACTIVE'
          AND unit.shipment_status = 'RECEIVED'
          AND category.id IS NOT NULL) AS eligible,
         EXISTS (
           SELECT 1 FROM unit_blocks block
           WHERE block.unit_id = unit.id
             AND block.blocked_period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
         ) AS blocked
       FROM units unit
       LEFT JOIN product_variants variant ON variant.id = unit.variant_id AND variant.is_active
       LEFT JOIN products product ON product.id = variant.product_id AND product.is_active
       LEFT JOIN categories category ON category.id = product.category_id AND category.is_active
       WHERE unit.id = ANY($1::uuid[])`,
      [unitIds, start.toISOString(), end.toISOString()],
    );
    const byId = new Map(candidates.map((unit) => [unit.unitId, unit]));
    return {
      rentalStart: start,
      rentalEnd: end,
      units: unitIds.map((unitId): AvailabilityResult => {
        const unit = byId.get(unitId.toLowerCase());
        if (!unit) return { unitId, available: false, code: 'UNIT_NOT_FOUND' };
        if (unit.ownerUserId === userId) return { unitId, available: false, code: 'OWNER_SELF_RENTAL' };
        if (!unit.eligible) return { unitId, available: false, code: 'UNIT_NOT_ELIGIBLE' };
        if (unit.blocked) return { unitId, available: false, code: 'UNIT_NOT_AVAILABLE' };
        return { unitId, available: true, code: null };
      }),
    };
  }

  async checkCart(userId: string): Promise<{ units: Array<AvailabilityResult & { rentalStart: Date | null; rentalEnd: Date | null }> }> {
    const cart = await this.dataSource.getRepository(CartEntity).findOne({
      where: { userId, status: 'ACTIVE' },
    });
    if (!cart) return { units: [] };
    const lines = await this.dataSource.getRepository(CartLineEntity).find({ where: { cartId: cart.id } });
    const items = lines.length
      ? await this.dataSource.getRepository(CartLineItemEntity).find({
          where: { cartLineId: In(lines.map((line) => line.id)) },
        })
      : [];
    const linesById = new Map(lines.map((line) => [line.id, line]));
    const units = await Promise.all(items.map(async (item) => {
      const line = linesById.get(item.cartLineId);
      const start = line?.rentalStart ?? null;
      const end = line?.rentalEnd ?? null;
      if (!start || !end || end.getTime() <= start.getTime()) {
        return {
          unitId: item.unitId,
          available: false,
          code: 'INVALID_RENTAL_PERIOD' as const,
          rentalStart: start,
          rentalEnd: end,
        };
      }
      const result = await this.inspect(userId, item.unitId, start, end);
      return { ...result, rentalStart: start, rentalEnd: end };
    }));
    return { units };
  }

  private assertPeriod(start: Date, end: Date): void {
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_RENTAL_PERIOD',
        message: 'Rental end must be after rental start',
      });
    }
  }

  private async inspect(userId: string, unitId: string, start: Date, end: Date,
    manager: EntityManager | DataSource = this.dataSource): Promise<AvailabilityResult> {
    const unit = await manager.getRepository(UnitEntity).findOne({ where: { id: unitId } });
    if (!unit) return { unitId, available: false, code: 'UNIT_NOT_FOUND' };
    if (unit.ownerUserId === userId) return { unitId, available: false, code: 'OWNER_SELF_RENTAL' };
    if (!await this.eligible(unit, manager)) return { unitId, available: false, code: 'UNIT_NOT_ELIGIBLE' };
    const blocked = await manager.query(
      `SELECT 1
       FROM unit_blocks
       WHERE unit_id = $1
         AND blocked_period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
       LIMIT 1`,
      [unitId, start.toISOString(), end.toISOString()],
    ) as unknown[];
    if (blocked.length) return { unitId, available: false, code: 'UNIT_NOT_AVAILABLE' };
    return { unitId, available: true, code: null };
  }

  evaluate(userId: string, unitId: string, start: Date, end: Date, manager?: EntityManager): Promise<AvailabilityResult> {
    return this.inspect(userId, unitId, start, end, manager);
  }

  private async eligible(unit: UnitEntity, manager: EntityManager | DataSource): Promise<boolean> {
    if (
      !['PROVIDER_OWNED', 'COMPANY_OWNED'].includes(unit.ownershipType) ||
      unit.approvalStatus !== 'APPROVED' ||
      unit.operationalStatus !== 'ACTIVE' ||
      unit.shipmentStatus !== 'RECEIVED'
    ) return false;
    const variant = await manager.getRepository(ProductVariantEntity).findOne({
      where: { id: unit.variantId, isActive: true },
    });
    if (!variant) return false;
    const product = await manager.getRepository(ProductEntity).findOne({
      where: { id: variant.productId, isActive: true },
    });
    if (!product) return false;
    const category = await manager.getRepository(CategoryEntity).findOne({
      where: { id: product.categoryId, isActive: true },
    });
    return Boolean(category);
  }
}
