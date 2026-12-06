import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, In } from 'typeorm';
import { AvailabilityService } from '../../../availability/services/availability.service';
import { billableDays, estimatedRentalTotal, splitRentalCommission, sumMoney } from '../../../cart/cart.pricing';
import { CartEntity, CartLineEntity, CartLineItemEntity } from '../../../cart/entities/cart.entities';
import { DeliveryZonesService } from '../../../delivery/zones/services/delivery-zones.service';
import { InsurancePolicyEntity } from '../../../insurance/entities/insurance.entities';
import { TechnicianFeeSettingEntity } from '../../../technicians/entities/technicians.entities';
import { AddressEntity } from '../../../users/entities/users.entities';
import { UnitEntity } from '../../../units/entities/units.entities';
import { CheckoutQuoteEntity, DeliveryAddressSnapshot, QuoteItemEntity } from '../../entities/orders.entities';

@Injectable()
export class QuotesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly availability: AvailabilityService,
    private readonly deliveryZones: DeliveryZonesService,
  ) {}

  async create(userId: string) {
    return this.dataSource.transaction(async (manager) => {
      const cart = await manager.getRepository(CartEntity).findOne({
        where: { userId, status: 'ACTIVE' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!cart) {
        throw new UnprocessableEntityException({ code: 'QUOTE_CART_EMPTY', message: 'The cart has no items' });
      }
      const lines = await manager.getRepository(CartLineEntity).find({ where: { cartId: cart.id } });
      const items = lines.length
        ? await manager.getRepository(CartLineItemEntity).find({
            where: { cartLineId: In(lines.map((line) => line.id)) },
          })
        : [];
      if (!items.length) {
        throw new UnprocessableEntityException({ code: 'QUOTE_CART_EMPTY', message: 'The cart has no items' });
      }
      const linesById = new Map(lines.map((line) => [line.id, line]));
      const packages = await manager.query<Array<{ id: string; type: QuoteItemEntity['packageTypeSnapshot'] }>>(
        'SELECT id, package_type AS type FROM packages WHERE id = ANY($1::uuid[])',
        [lines.flatMap((line) => line.packageId ? [line.packageId] : [])],
      );
      const packageTypesById = new Map(packages.map(({ id, type }) => [id, type]));
      const units = await manager.getRepository(UnitEntity).find({
        where: { id: In([...new Set(items.map((item) => item.unitId))]) },
      });
      const unitsById = new Map(units.map((unit) => [unit.id, unit]));
      const policies = await manager.getRepository(InsurancePolicyEntity).find({
        where: { variantId: In([...new Set(items.map((item) => item.variantId))]), isActive: true },
      });
      const policiesByVariant = new Map(policies.map((policy) => [policy.variantId, policy]));
      const priced: Array<{
        item: CartLineItemEntity;
        line: CartLineEntity;
        rentalAmount: string;
        insuranceAmount: string;
        ownerUserId: string | null;
        platformCommission: string;
        ownerAmount: string;
      }> = [];
      for (const item of items) {
        const line = linesById.get(item.cartLineId);
        if (!line?.rentalStart || !line.rentalEnd || line.rentalEnd.getTime() <= line.rentalStart.getTime()) {
          throw new UnprocessableEntityException({
            code: 'INVALID_RENTAL_PERIOD',
            message: 'Rental end must be after rental start',
          });
        }
        const result = await this.availability.evaluate(userId, item.unitId, line.rentalStart, line.rentalEnd, manager);
        if (!result.available) this.rejectUnit(result.code, item.unitId);
        if (await this.cartOverlap(manager, cart.id, item, line.rentalStart, line.rentalEnd)) {
          throw new ConflictException({
            code: 'UNIT_NOT_AVAILABLE',
            message: 'The unit is not available for the requested period',
          });
        }
        const unit = unitsById.get(item.unitId);
        const policy = policiesByVariant.get(item.variantId);
        if (!unit || !policy) {
          throw new UnprocessableEntityException({
            code: 'QUOTE_INSURANCE_MISSING',
            message: 'The unit has no active insurance amount',
          });
        }
        const rentalAmount = estimatedRentalTotal(unit.rentalPrice, billableDays(line.rentalStart, line.rentalEnd));
        const split = splitRentalCommission(rentalAmount);
        priced.push({
          item,
          line,
          rentalAmount,
          insuranceAmount: policy.insuranceAmount,
          ownerUserId: unit.ownerUserId,
          platformCommission: split.platformCommission,
          ownerAmount: split.ownerAmount,
        });
      }
      const delivery = await this.deliveryFor(manager, userId, lines);
      const technician = await this.technicianFor(manager, lines);
      const rentalTotal = sumMoney(priced.map((row) => row.rentalAmount));
      const insuranceTotal = sumMoney(priced.map((row) => row.insuranceAmount));
      const totalAmount = sumMoney([rentalTotal, insuranceTotal, delivery.fee, technician.fee]);
      const now = new Date();
      const quotes = manager.getRepository(CheckoutQuoteEntity);
      const quote = await quotes.save(quotes.create({
        userId,
        cartId: cart.id,
        quoteToken: randomBytes(32).toString('base64url'),
        rentalTotal,
        insuranceTotal,
        deliveryZoneId: delivery.zoneId,
        deliveryFee: delivery.fee,
        technicianRequested: technician.requested,
        technicianStart: technician.start,
        technicianEnd: technician.end,
        technicianFee: technician.fee,
        totalAmount,
        currency: 'SYP',
        status: 'PENDING',
        expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
        createdAt: now,
      }));
      const quoteItems = manager.getRepository(QuoteItemEntity);
      const savedItems = [];
      for (const row of priced) {
        savedItems.push(await quoteItems.save(quoteItems.create({
          quoteId: quote.id,
          cartLineId: row.item.cartLineId,
          rentalStart: row.line.rentalStart,
          rentalEnd: row.line.rentalEnd,
          packageIdSnapshot: row.line.packageId,
          packageTypeSnapshot: (row.line.packageId && packageTypesById.get(row.line.packageId)) || 'CUSTOM',
          lineNameSnapshot: row.line.lineName,
          deliveryAddressSnapshot: delivery.address,
          variantId: row.item.variantId,
          unitId: row.item.unitId,
          ownerUserId: row.ownerUserId,
          rentalPrice: row.rentalAmount,
          insuranceAmount: row.insuranceAmount,
          commissionRate: '15.00',
          ownerAmount: row.ownerAmount,
          platformCommission: row.platformCommission,
        })));
      }
      return this.view(quote, savedItems.sort((a, b) => a.id.localeCompare(b.id)));
    });
  }

  async get(userId: string, quoteId: string) {
    const quote = await this.dataSource.getRepository(CheckoutQuoteEntity).findOne({
      where: { id: quoteId, userId },
    });
    if (!quote) throw new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' });
    const items = await this.dataSource.getRepository(QuoteItemEntity).find({
      where: { quoteId }, order: { id: 'ASC' },
    });
    return this.view(quote, items);
  }

  private rejectUnit(code: AvailabilityResultCode, unitId: string): never {
    if (code === 'UNIT_NOT_FOUND') {
      throw new NotFoundException({ code, message: 'Unit not found' });
    }
    if (code === 'UNIT_NOT_AVAILABLE') {
      throw new ConflictException({ code, message: 'The unit is not available for the requested period' });
    }
    if (code === 'OWNER_SELF_RENTAL') {
      throw new UnprocessableEntityException({ code, message: 'An owner cannot rent their own unit' });
    }
    throw new UnprocessableEntityException({
      code: code ?? 'UNIT_NOT_ELIGIBLE',
      message: `The unit ${unitId} is not eligible for rental`,
    });
  }

  private async cartOverlap(
    manager: EntityManager,
    cartId: string,
    item: CartLineItemEntity,
    start: Date,
    end: Date,
  ): Promise<boolean> {
    const rows = await manager.query(
      `SELECT 1
       FROM cart_line_items item
       JOIN cart_lines line ON line.id = item.cart_line_id
       WHERE line.cart_id = $1
         AND item.unit_id = $2
         AND item.id IS DISTINCT FROM $3::uuid
         AND line.rental_start < $5::timestamptz
         AND $4::timestamptz < line.rental_end
       LIMIT 1`,
      [cartId, item.unitId, item.id, start.toISOString(), end.toISOString()],
    ) as unknown[];
    return rows.length > 0;
  }

  private async deliveryFor(
    manager: EntityManager,
    userId: string,
    lines: CartLineEntity[],
  ): Promise<{ zoneId: string; fee: string; address: DeliveryAddressSnapshot }> {
    const addressIds = [...new Set(lines.map((line) => line.deliveryAddressId))];
    if (addressIds.some((addressId) => !addressId)) {
      throw new UnprocessableEntityException({
        code: 'QUOTE_DELIVERY_UNRESOLVED',
        message: 'Every cart line needs a delivery address in one zone',
      });
    }
    const addresses = await manager.getRepository(AddressEntity).find({
      where: { id: In(addressIds as string[]), userId },
    });
    if (addresses.length !== addressIds.length) {
      throw new NotFoundException({ code: 'ADDRESS_NOT_FOUND', message: 'Address not found' });
    }
    if (addresses.length !== 1) {
      throw new UnprocessableEntityException({
        code: 'QUOTE_DELIVERY_UNRESOLVED',
        message: 'A quote requires one delivery address for all items',
      });
    }
    const [{ id, label, recipientName, recipientPhone, country, city, area, street, building,
      floor, apartment, latitude, longitude, additionalDirections }] = addresses;
    try {
      const zone = await this.deliveryZones.resolveAddress(city, area, manager);
      return { zoneId: zone.id, fee: zone.deliveryFee, address: { id, label, recipientName, recipientPhone,
        country, city, area, street, building, floor, apartment, latitude, longitude, additionalDirections } };
    } catch (error) {
      if (!(error instanceof UnprocessableEntityException)) throw error;
      throw new UnprocessableEntityException({
        code: 'QUOTE_DELIVERY_UNRESOLVED',
        message: 'The delivery address must belong to an active zone',
      });
    }
  }

  private async technicianFor(manager: EntityManager, lines: CartLineEntity[]) {
    const line = lines.find((entry) => entry.technicianRequested) ?? null;
    if (!line) {
      return { requested: false, start: null, end: null, fee: '0.00' };
    }
    const setting = await manager.getRepository(TechnicianFeeSettingEntity).findOne({ where: { isActive: true } });
    if (!setting || !line.technicianStart || !line.technicianEnd) {
      throw new UnprocessableEntityException({
        code: 'QUOTE_TECHNICIAN_FEE_MISSING',
        message: 'The requested technician has no active fee',
      });
    }
    return {
      requested: true,
      start: line.technicianStart,
      end: line.technicianEnd,
      fee: setting.fee,
    };
  }

  private view(quote: CheckoutQuoteEntity, items: QuoteItemEntity[]) {
    return {
      id: quote.id,
      cartId: quote.cartId,
      status: quote.status,
      currency: quote.currency,
      expiresAt: quote.expiresAt,
      rentalTotal: quote.rentalTotal,
      insuranceTotal: quote.insuranceTotal,
      deliveryZoneId: quote.deliveryZoneId,
      deliveryFee: quote.deliveryFee,
      technician: {
        requested: quote.technicianRequested,
        start: quote.technicianStart,
        end: quote.technicianEnd,
        fee: quote.technicianFee,
      },
      totalAmount: quote.totalAmount,
      items: items.map((item) => ({
        id: item.id,
        cartLineId: item.cartLineId,
        rentalStart: item.rentalStart,
        rentalEnd: item.rentalEnd,
        deliveryAddress: item.deliveryAddressSnapshot,
        unitId: item.unitId,
        variantId: item.variantId,
        ownerUserId: item.ownerUserId,
        rentalAmount: item.rentalPrice,
        insuranceAmount: item.insuranceAmount,
        commissionRate: item.commissionRate,
        platformCommission: item.platformCommission,
        ownerAmount: item.ownerAmount,
      })),
    };
  }
}

type AvailabilityResultCode = 'UNIT_NOT_FOUND' | 'UNIT_NOT_ELIGIBLE' | 'OWNER_SELF_RENTAL' | 'UNIT_NOT_AVAILABLE' | 'INVALID_RENTAL_PERIOD' | null;
