import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, QueryFailedError, Repository } from 'typeorm';
import {
  DeliveryZoneAreaEntity,
  DeliveryZoneEntity,
} from '../../entities/delivery.entities';
import {
  CreateDeliveryZoneAreaDto,
} from '../dto/delivery-zone.dto';

@Injectable()
export class DeliveryZonesService {
  constructor(
    @InjectRepository(DeliveryZoneEntity) private readonly zones: Repository<DeliveryZoneEntity>,
    @InjectRepository(DeliveryZoneAreaEntity) private readonly areas: Repository<DeliveryZoneAreaEntity>,
  ) {}

  async list() {
    const zones = await this.zones.find({
      where: [{ name: 'Damascus' }, { name: 'Rural Damascus' }],
      order: { name: 'ASC' },
    });
    const areas = zones.length
      ? await this.areas.find({
          where: zones.map((zone) => ({ deliveryZoneId: zone.id })),
          order: { city: 'ASC', area: 'ASC' },
        })
      : [];
    return zones.map((zone) => ({
      ...zone,
      areas: areas
        .filter((area) => area.deliveryZoneId === zone.id)
        .map(({ id, city, area }) => ({ id, city, area })),
    }));
  }

  async addArea(zoneId: string, input: CreateDeliveryZoneAreaDto) {
    const zone = await this.findFixedZone(zoneId);
    const city = input.city.trim();
    const area = input.area.trim();
    const existing = await this.areas.createQueryBuilder('area')
      .where('LOWER(BTRIM(area.city)) = LOWER(BTRIM(:city))', { city })
      .andWhere('LOWER(BTRIM(area.area)) = LOWER(BTRIM(:area))', { area })
      .getOne();
    if (existing) throw new ConflictException('DELIVERY_AREA_ALREADY_MAPPED');
    try {
      return await this.areas.save(this.areas.create({
        deliveryZoneId: zone.id,
        city,
        area,
        createdAt: new Date(),
      }));
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('DELIVERY_AREA_ALREADY_MAPPED');
      }
      throw error;
    }
  }

  async removeArea(areaId: string) {
    const area = await this.areas.findOne({ where: { id: areaId } });
    if (!area) throw new NotFoundException('DELIVERY_AREA_NOT_FOUND');
    await this.areas.remove(area);
    return { deleted: true };
  }

  async resolveAddress(city: string, area: string, manager?: EntityManager) {
    const areas = manager?.getRepository(DeliveryZoneAreaEntity) ?? this.areas;
    const matches = await areas.createQueryBuilder('area')
      .innerJoin(DeliveryZoneEntity, 'zone', 'zone.id = area.delivery_zone_id')
      .select([
        'zone.id AS id',
        'zone.name AS name',
        'zone.delivery_fee AS "deliveryFee"',
      ])
      .where('LOWER(BTRIM(area.city)) = LOWER(BTRIM(:city))', { city })
      .andWhere('LOWER(BTRIM(area.area)) = LOWER(BTRIM(:area))', { area })
      .andWhere('zone.is_active = true')
      .getRawMany<{ id: string; name: string; deliveryFee: string }>();
    if (matches.length !== 1) {
      throw new UnprocessableEntityException('DELIVERY_ZONE_UNAVAILABLE');
    }
    return matches[0];
  }

  private async findFixedZone(zoneId: string): Promise<DeliveryZoneEntity> {
    const zone = await this.zones.findOne({
      where: [
        { id: zoneId, name: 'Damascus' },
        { id: zoneId, name: 'Rural Damascus' },
      ],
    });
    if (!zone) throw new NotFoundException('DELIVERY_ZONE_NOT_FOUND');
    return zone;
  }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof QueryFailedError &&
      typeof error.driverError === 'object' &&
      error.driverError !== null &&
      'code' in error.driverError &&
      error.driverError.code === '23505';
  }
}
