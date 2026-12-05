import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { CategoryEntity } from '../../categories/entities/categories.entities';
import { DeliveryZonesService } from '../../delivery/zones/services/delivery-zones.service';
import { InsurancePolicyEntity } from '../../insurance/entities/insurance.entities';
import { ProductEntity, ProductVariantEntity } from '../../products/entities/products.entities';
import { PackageEntity, PackageItemEntity } from '../../packages/entities/packages.entities';
import { TechnicianFeeSettingEntity } from '../../technicians/entities/technicians.entities';
import { UnitEntity } from '../../units/entities/units.entities';
import { AddressEntity } from '../../users/entities/users.entities';
import { billableDays, estimatedRentalTotal, sumMoney } from '../cart.pricing';
import { AddCartItemDto, AddCartPackageDto, UpdateCartDto, UpdateCartItemDto } from '../dto/cart.dto';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../entities/cart.entities';

export interface CartItemView {
  id: string;
  quantity: 1;
  unit: {
    id: string;
    variantId: string;
    title: string | null;
    conditionGrade: string | null;
    dailyRentalPrice: string | null;
  };
  rentalStart: Date | null;
  rentalEnd: Date | null;
  billableDays: number | null;
  estimatedRentalTotal: string | null;
  insuranceAmount: string | null;
  deliveryAddressId: string | null;
  deliveryZone: {
    id: string;
    name: string;
    fee: string;
  } | null;
  lineId: string;
  package: {
    id: string;
    name: string;
    packageType: 'CURATED' | 'CUSTOM';
  } | null;
}

export interface CartView {
  id: string;
  status: 'ACTIVE';
  technician: {
    requested: boolean;
    start: Date | null;
    end: Date | null;
    fee: string | null;
  };
  lines: Array<{
    id: string;
    package: CartItemView['package'];
    estimatedRentalTotal: string | null;
  }>;
  items: CartItemView[];
}

@Injectable()
export class CartService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly deliveryZones: DeliveryZonesService,
  ) {}

  get(userId: string): Promise<CartView> {
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      return this.present(manager, cart, userId);
    });
  }

  addItem(userId: string, input: AddCartItemDto): Promise<CartView> {
    const start = new Date(input.rentalStart);
    const end = new Date(input.rentalEnd);
    this.assertPeriod(start, end);
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      const unit = await this.requireRentableUnit(manager, userId, input.unitId);
      await this.assertAvailable(manager, cart.id, unit.id, start, end, null);
      const now = new Date();
      const line = await manager.getRepository(CartLineEntity).save(
        manager.getRepository(CartLineEntity).create({
          cartId: cart.id,
          packageId: null,
          lineName: null,
          rentalStart: start,
          rentalEnd: end,
          deliveryAddressId: null,
          technicianRequested: false,
          technicianStart: null,
          technicianEnd: null,
          createdAt: now,
        }),
      );
      await manager.getRepository(CartLineItemEntity).save(
        manager.getRepository(CartLineItemEntity).create({
          cartLineId: line.id,
          variantId: unit.variantId,
          unitId: unit.id,
          quantity: 1,
          createdAt: now,
        }),
      );
      cart.updatedAt = now;
      await manager.getRepository(CartEntity).save(cart);
      return this.present(manager, cart, userId);
    });
  }

  addPackage(userId: string, input: AddCartPackageDto): Promise<CartView> {
    const start = new Date(input.rentalStart);
    const end = new Date(input.rentalEnd);
    this.assertPeriod(start, end);
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      const packageRecord = await this.packageForCart(manager, userId, input.packageId);
      const packageItems = await manager.getRepository(PackageItemEntity).find({
        where: { packageId: packageRecord.id },
      });
      const selections = this.packageSelections(packageItems, input.units);
      const chosen: Array<{ unit: UnitEntity }> = [];
      for (const selection of selections) {
        const unit = await this.requireRentableUnit(manager, userId, selection.unitId);
        if (unit.variantId !== selection.packageItem.variantId) {
          throw new UnprocessableEntityException({
            code: 'PACKAGE_UNIT_VARIANT_MISMATCH',
            message: 'The selected unit does not match the package item',
          });
        }
        await this.assertAvailable(manager, cart.id, unit.id, start, end, null);
        chosen.push({ unit });
      }
      const now = new Date();
      const line = await manager.getRepository(CartLineEntity).save(
        manager.getRepository(CartLineEntity).create({
          cartId: cart.id,
          packageId: packageRecord.id,
          lineName: packageRecord.name,
          rentalStart: start,
          rentalEnd: end,
          deliveryAddressId: null,
          technicianRequested: false,
          technicianStart: null,
          technicianEnd: null,
          createdAt: now,
        }),
      );
      for (const selection of chosen) {
        await manager.getRepository(CartLineItemEntity).save(
          manager.getRepository(CartLineItemEntity).create({
            cartLineId: line.id,
            variantId: selection.unit.variantId,
            unitId: selection.unit.id,
            quantity: 1,
            createdAt: now,
          }),
        );
      }
      cart.updatedAt = now;
      await manager.getRepository(CartEntity).save(cart);
      return this.present(manager, cart, userId);
    });
  }

  updateItem(userId: string, itemId: string, input: UpdateCartItemDto): Promise<CartView> {
    if (
      input.rentalStart === undefined &&
      input.rentalEnd === undefined &&
      input.deliveryAddressId === undefined
    ) {
      throw new BadRequestException({
        code: 'CART_ITEM_UPDATE_EMPTY',
        message: 'At least one cart item field is required',
      });
    }
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      const { line, item } = await this.ownedItem(manager, cart, itemId);
      const start = input.rentalStart === undefined ? line.rentalStart : new Date(input.rentalStart);
      const end = input.rentalEnd === undefined ? line.rentalEnd : new Date(input.rentalEnd);
      if (!start || !end) {
        throw new BadRequestException({
          code: 'INVALID_RENTAL_PERIOD',
          message: 'Rental end must be after rental start',
        });
      }
      this.assertPeriod(start, end);
      if (input.deliveryAddressId !== undefined) {
        await this.requireAddress(manager, userId, input.deliveryAddressId);
        line.deliveryAddressId = input.deliveryAddressId;
      }
      const lineItems = await manager.getRepository(CartLineItemEntity).find({
        where: { cartLineId: line.id },
      });
      for (const sibling of lineItems) {
        const siblingUnit = await this.requireRentableUnit(manager, userId, sibling.unitId);
        await this.assertAvailable(manager, cart.id, sibling.unitId, start, end, sibling.id);
        if (sibling.id === item.id) {
          item.quantity = 1;
          item.variantId = siblingUnit.variantId;
        }
      }
      line.rentalStart = start;
      line.rentalEnd = end;
      await manager.getRepository(CartLineEntity).save(line);
      await manager.getRepository(CartLineItemEntity).save(item);
      cart.updatedAt = new Date();
      await manager.getRepository(CartEntity).save(cart);
      return this.present(manager, cart, userId);
    });
  }

  removeItem(userId: string, itemId: string): Promise<{ deleted: true }> {
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      const { line, item } = await this.ownedItem(manager, cart, itemId);
      const lineItems = await manager.getRepository(CartLineItemEntity).find({
        where: { cartLineId: line.id },
      });
      if (lineItems.length > 1) {
        await manager.getRepository(CartLineItemEntity).delete({ id: item.id, cartLineId: line.id });
      } else {
        await this.detachLine(manager, cart.id, line);
      }
      cart.updatedAt = new Date();
      await manager.getRepository(CartEntity).save(cart);
      return { deleted: true };
    });
  }

  updateTechnician(userId: string, input: UpdateCartDto): Promise<CartView> {
    const start = input.technicianStart ? new Date(input.technicianStart) : null;
    const end = input.technicianEnd ? new Date(input.technicianEnd) : null;
    if (input.technicianRequested) {
      if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
        throw new BadRequestException({
          code: 'INVALID_TECHNICIAN_WINDOW',
          message: 'Technician end must be after technician start',
        });
      }
    }
    return this.dataSource.transaction(async (manager) => {
      const cart = await this.activeCart(manager, userId);
      const lines = await manager.getRepository(CartLineEntity).find({
        where: { cartId: cart.id },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      if (input.technicianRequested && lines.length === 0) {
        throw new UnprocessableEntityException({
          code: 'TECHNICIAN_REQUIRES_ITEM',
          message: 'A technician can be requested only when the cart has an item',
        });
      }
      for (const line of lines) {
        line.technicianRequested = false;
        line.technicianStart = null;
        line.technicianEnd = null;
        await manager.getRepository(CartLineEntity).save(line);
      }
      if (input.technicianRequested && lines[0]) {
        lines[0].technicianRequested = true;
        lines[0].technicianStart = start;
        lines[0].technicianEnd = end;
        await manager.getRepository(CartLineEntity).save(lines[0]);
      }
      cart.updatedAt = new Date();
      await manager.getRepository(CartEntity).save(cart);
      return this.present(manager, cart, userId);
    });
  }

  private async activeCart(manager: EntityManager, userId: string): Promise<CartEntity> {
    const carts = manager.getRepository(CartEntity);
    const existing = await carts.findOne({
      where: { userId, status: 'ACTIVE' },
      lock: { mode: 'pessimistic_write' },
    });
    if (existing) return existing;
    const now = new Date();
    await manager.query(
      `INSERT INTO carts (user_id, status, created_at, updated_at)
       VALUES ($1, 'ACTIVE', $2, $2)
       ON CONFLICT (user_id) WHERE status = 'ACTIVE' DO NOTHING`,
      [userId, now],
    );
    const active = await carts.findOne({
      where: { userId, status: 'ACTIVE' },
      lock: { mode: 'pessimistic_write' },
    });
    if (!active) throw new Error('Failed to lock the active cart');
    return active;
  }

  private async ownedItem(
    manager: EntityManager,
    cart: CartEntity,
    itemId: string,
  ): Promise<{ line: CartLineEntity; item: CartLineItemEntity }> {
    const item = await manager.getRepository(CartLineItemEntity).findOne({ where: { id: itemId } });
    const line = item
      ? await manager.getRepository(CartLineEntity).findOne({ where: { id: item.cartLineId } })
      : null;
    if (!item || !line || line.cartId !== cart.id) {
      throw new NotFoundException({
        code: 'CART_ITEM_NOT_FOUND',
        message: 'Cart item not found',
      });
    }
    return { line, item };
  }

  private async requireRentableUnit(
    manager: EntityManager,
    userId: string,
    unitId: string,
  ): Promise<UnitEntity> {
    const unit = await manager.getRepository(UnitEntity).findOne({ where: { id: unitId } });
    if (!unit) {
      throw new NotFoundException({ code: 'UNIT_NOT_FOUND', message: 'Unit not found' });
    }
    if (unit.ownerUserId === userId) {
      throw new UnprocessableEntityException({
        code: 'OWNER_SELF_RENTAL',
        message: 'An owner cannot rent their own unit',
      });
    }
    const catalogActive = await this.catalogActive(manager, unit.variantId);
    if (
      !['PROVIDER_OWNED', 'COMPANY_OWNED'].includes(unit.ownershipType) ||
      unit.approvalStatus !== 'APPROVED' ||
      unit.operationalStatus !== 'ACTIVE' ||
      unit.shipmentStatus !== 'RECEIVED' ||
      !catalogActive
    ) {
      throw new UnprocessableEntityException({
        code: 'UNIT_NOT_ELIGIBLE',
        message: 'The unit is not eligible for rental',
      });
    }
    return unit;
  }

  private async catalogActive(manager: EntityManager, variantId: string): Promise<boolean> {
    const variant = await manager.getRepository(ProductVariantEntity).findOne({
      where: { id: variantId, isActive: true },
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

  private assertPeriod(start: Date, end: Date): void {
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_RENTAL_PERIOD',
        message: 'Rental end must be after rental start',
      });
    }
  }

  private async assertAvailable(
    manager: EntityManager,
    cartId: string,
    unitId: string,
    start: Date,
    end: Date,
    excludeItemId: string | null,
  ): Promise<void> {
    const blocks = await manager.query(
      `SELECT 1
       FROM unit_blocks
       WHERE unit_id = $1
         AND blocked_period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
       LIMIT 1`,
      [unitId, start.toISOString(), end.toISOString()],
    ) as unknown[];
    const cartOverlaps = await manager.query(
      `SELECT 1
       FROM cart_line_items item
       JOIN cart_lines line ON line.id = item.cart_line_id
       WHERE line.cart_id = $1
         AND item.unit_id = $2
         AND item.id IS DISTINCT FROM $3::uuid
         AND line.rental_start < $5::timestamptz
         AND $4::timestamptz < line.rental_end
       LIMIT 1`,
      [cartId, unitId, excludeItemId, start.toISOString(), end.toISOString()],
    ) as unknown[];
    if (blocks.length || cartOverlaps.length) {
      throw new ConflictException({
        code: 'UNIT_NOT_AVAILABLE',
        message: 'The unit is not available for the requested period',
      });
    }
  }

  private async requireAddress(
    manager: EntityManager,
    userId: string,
    addressId: string,
  ): Promise<void> {
    const address = await manager.getRepository(AddressEntity).findOne({
      where: { id: addressId, userId },
    });
    if (!address) {
      throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', message: 'Address not found' });
    }
  }

  private async packageForCart(
    manager: EntityManager,
    userId: string,
    packageId: string,
  ): Promise<PackageEntity> {
    const packageRecord = await manager.getRepository(PackageEntity).findOne({ where: { id: packageId } });
    const visible = packageRecord?.packageType === 'CURATED'
      || (packageRecord?.packageType === 'CUSTOM' && packageRecord.createdBy === userId);
    if (!packageRecord || !visible || !packageRecord.isActive) {
      throw new NotFoundException({ code: 'PACKAGE_NOT_FOUND', message: 'Package not found' });
    }
    return packageRecord;
  }

  private packageSelections(
    packageItems: PackageItemEntity[],
    units: AddCartPackageDto['units'],
  ): Array<{ packageItem: PackageItemEntity; unitId: string }> {
    if (packageItems.length === 0) {
      throw new UnprocessableEntityException({
        code: 'PACKAGE_EMPTY',
        message: 'The package has no items',
      });
    }
    const remaining = new Map(packageItems.map((item) => [item.id, item.quantity]));
    const unitIds = new Set<string>();
    const selections: Array<{ packageItem: PackageItemEntity; unitId: string }> = [];
    for (const selection of units) {
      const packageItem = packageItems.find((item) => item.id === selection.packageItemId);
      const left = packageItem ? remaining.get(packageItem.id) : undefined;
      if (!packageItem || left === undefined || left < 1 || unitIds.has(selection.unitId)) {
        throw new UnprocessableEntityException({
          code: 'PACKAGE_SELECTION_INVALID',
          message: 'Select a distinct eligible unit for every package quantity',
        });
      }
      remaining.set(packageItem.id, left - 1);
      unitIds.add(selection.unitId);
      selections.push({ packageItem, unitId: selection.unitId });
    }
    if ([...remaining.values()].some((left) => left !== 0)) {
      throw new UnprocessableEntityException({
        code: 'PACKAGE_SELECTION_INVALID',
        message: 'Select a distinct eligible unit for every package quantity',
      });
    }
    return selections;
  }

  private async detachLine(
    manager: EntityManager,
    cartId: string,
    line: CartLineEntity,
  ): Promise<void> {
    const lines = manager.getRepository(CartLineEntity);
    if (line.technicianRequested) {
      const others = (await lines.find({
        where: { cartId },
        order: { createdAt: 'ASC', id: 'ASC' },
      })).filter((entry) => entry.id !== line.id);
      const next = others[0];
      if (next) {
        const technicianStart = line.technicianStart;
        const technicianEnd = line.technicianEnd;
        line.technicianRequested = false;
        line.technicianStart = null;
        line.technicianEnd = null;
        await lines.save(line);
        next.technicianRequested = true;
        next.technicianStart = technicianStart;
        next.technicianEnd = technicianEnd;
        await lines.save(next);
      }
    }
    await manager.getRepository(CartLineItemEntity).delete({ cartLineId: line.id });
    await lines.delete({ id: line.id });
  }

  private async present(manager: EntityManager, cart: CartEntity, userId: string): Promise<CartView> {
    const lines = await manager.getRepository(CartLineEntity).find({
      where: { cartId: cart.id },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    const lineItems = lines.length
      ? await manager.getRepository(CartLineItemEntity).find({
          where: { cartLineId: In(lines.map((line) => line.id)) },
        })
      : [];
    const units = lineItems.length
      ? await manager.getRepository(UnitEntity).find({
          where: { id: In([...new Set(lineItems.map((item) => item.unitId))]) },
        })
      : [];
    const variantIds = [...new Set(lineItems.map((item) => item.variantId))];
    const policies = variantIds.length
      ? await manager.getRepository(InsurancePolicyEntity).find({
          where: { variantId: In(variantIds), isActive: true },
        })
      : [];
    const addressIds = [...new Set(lines.flatMap((line) => line.deliveryAddressId ? [line.deliveryAddressId] : []))];
    const addresses = addressIds.length
      ? await manager.getRepository(AddressEntity).find({
          where: { id: In(addressIds), userId },
        })
      : [];
    const technicianLine = lines.find((line) => line.technicianRequested) ?? null;
    const technicianFee = technicianLine
      ? await manager.getRepository(TechnicianFeeSettingEntity).findOne({ where: { isActive: true } })
      : null;
    const packageIds = [...new Set(lines.flatMap((line) => line.packageId ? [line.packageId] : []))];
    const packageRows = packageIds.length
      ? await manager.getRepository(PackageEntity).find({ where: { id: In(packageIds) } })
      : [];
    const unitsById = new Map(units.map((unit) => [unit.id, unit]));
    const packagesById = new Map(packageRows.map((record) => [record.id, record]));
    const policiesByVariant = new Map(policies.map((policy) => [policy.variantId, policy]));
    const zonesByAddress = new Map<string, CartItemView['deliveryZone']>();
    for (const address of addresses) {
      zonesByAddress.set(address.id, await this.zoneFor(address));
    }
    const linesById = new Map(lines.map((line) => [line.id, line]));
    const items = lineItems
      .slice()
      .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
      .map((item) => {
        const line = linesById.get(item.cartLineId);
        const unit = unitsById.get(item.unitId);
        const packageRecord = line?.packageId ? packagesById.get(line.packageId) : undefined;
        const start = line?.rentalStart ?? null;
        const end = line?.rentalEnd ?? null;
        const days = start && end && end.getTime() > start.getTime() ? billableDays(start, end) : null;
        const addressId = line?.deliveryAddressId ?? null;
        return {
          id: item.id,
          quantity: 1 as const,
          unit: {
            id: item.unitId,
            variantId: item.variantId,
            title: unit?.title ?? null,
            conditionGrade: unit?.conditionGrade ?? null,
            dailyRentalPrice: unit?.rentalPrice ?? null,
          },
          rentalStart: start,
          rentalEnd: end,
          billableDays: days,
          estimatedRentalTotal: unit && days !== null
            ? estimatedRentalTotal(unit.rentalPrice, days)
            : null,
          insuranceAmount: policiesByVariant.get(item.variantId)?.insuranceAmount ?? null,
          deliveryAddressId: addressId,
          deliveryZone: addressId ? zonesByAddress.get(addressId) ?? null : null,
          lineId: item.cartLineId,
          package: packageRecord ? {
            id: packageRecord.id,
            name: packageRecord.name,
            packageType: packageRecord.packageType,
          } : null,
        };
      });
    return {
      id: cart.id,
      status: 'ACTIVE',
      technician: {
        requested: Boolean(technicianLine),
        start: technicianLine?.technicianStart ?? null,
        end: technicianLine?.technicianEnd ?? null,
        fee: technicianLine ? technicianFee?.fee ?? null : null,
      },
      lines: lines.map((line) => {
        const packageRecord = line.packageId ? packagesById.get(line.packageId) : undefined;
        const totals = items
          .filter((item) => item.lineId === line.id)
          .map((item) => item.estimatedRentalTotal);
        return {
          id: line.id,
          package: packageRecord ? {
            id: packageRecord.id,
            name: packageRecord.name,
            packageType: packageRecord.packageType,
          } : null,
          estimatedRentalTotal: totals.every((total): total is string => total !== null)
            ? sumMoney(totals)
            : null,
        };
      }),
      items,
    };
  }

  private async zoneFor(address: AddressEntity): Promise<CartItemView['deliveryZone']> {
    try {
      const zone = await this.deliveryZones.resolveAddress(address.city, address.area);
      return { id: zone.id, name: zone.name, fee: zone.deliveryFee };
    } catch (error) {
      if (error instanceof UnprocessableEntityException) return null;
      throw error;
    }
  }

}
