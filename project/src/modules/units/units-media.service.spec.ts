import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/auth.decorators';
import { RolesGuard } from '../auth/auth.guards';
import { CategoryEntity } from '../categories/entities/categories.entities';
import { MediaEntity } from '../media/entities/media.entity';
import { ProductEntity, ProductVariantEntity } from '../products/entities/products.entities';
import { AdminUnitsController } from './management/controllers/units.controller';
import { UnitsService } from './management/services/units.service';
import { UnitEntity, UnitMediaEntity } from './entities/units.entities';

const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UNIT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MEDIA_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const VARIANT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

function repository() {
  return {
    findOne: jest.fn(),
    find: jest.fn().mockResolvedValue([]),
    findByIds: jest.fn().mockResolvedValue([]),
    create: jest.fn((value: Record<string, unknown>) => value),
    save: jest.fn(async (value: Record<string, unknown> | Record<string, unknown>[]) => value),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };
}

function createHarness() {
  const units = repository();
  const variants = repository();
  const products = repository();
  const categories = repository();
  const unitMedia = repository();
  const media = repository();
  variants.findOne.mockResolvedValue({ id: VARIANT_ID, productId: 'product', isActive: true });
  products.findOne.mockResolvedValue({ id: 'product', categoryId: 'category', isActive: true });
  categories.findOne.mockResolvedValue({ id: 'category', isActive: true });
  units.save.mockImplementation(async (value: Record<string, unknown> | Record<string, unknown>[]) => (
    Array.isArray(value) ? value : { ...value, id: UNIT_ID }
  ));
  const repositories = new Map<unknown, object>([
    [UnitEntity, units],
    [MediaEntity, media],
    [UnitMediaEntity, unitMedia],
    [ProductVariantEntity, variants],
    [ProductEntity, products],
    [CategoryEntity, categories],
  ]);
  const manager = {
    getRepository: (entity: unknown) => {
      const resolved = repositories.get(entity);
      if (!resolved) throw new Error('unexpected repository');
      return resolved;
    },
  };
  const service = new UnitsService(
    units as never,
    variants as never,
    products as never,
    categories as never,
    repository() as never,
    unitMedia as never,
    { transaction: async (work: (value: typeof manager) => Promise<unknown>) => work(manager) } as never,
  );
  return { service, units, media, unitMedia };
}

const companyInput = {
  variantId: VARIANT_ID,
  title: 'Company drill',
  rentalPrice: 10,
};

describe('Company unit media', () => {
  it('creates a company unit with and without images', async () => {
    const withMedia = createHarness();
    withMedia.media.find.mockResolvedValue([{ id: MEDIA_ID, uploadedBy: ADMIN_ID }]);
    withMedia.unitMedia.find.mockResolvedValue([{ unitId: UNIT_ID, mediaId: MEDIA_ID, sortOrder: 0 }]);
    const created = await withMedia.service.createCompanyUnit(ADMIN_ID, {
      ...companyInput,
      mediaIds: [MEDIA_ID],
    });
    expect(created.media).toEqual([{ id: MEDIA_ID, url: `/api/v1/media/${MEDIA_ID}` }]);
    expect(withMedia.unitMedia.save).toHaveBeenCalledWith([
      expect.objectContaining({ unitId: UNIT_ID, mediaId: MEDIA_ID, sortOrder: 0 }),
    ]);

    const withoutMedia = createHarness();
    const plain = await withoutMedia.service.createCompanyUnit(ADMIN_ID, companyInput);
    expect(plain.media).toEqual([]);
    expect(withoutMedia.unitMedia.save).not.toHaveBeenCalled();
  });

  it('rejects unknown, duplicate, and unowned media', async () => {
    const missing = createHarness();
    missing.media.find.mockResolvedValue([]);
    await expect(missing.service.createCompanyUnit(ADMIN_ID, { ...companyInput, mediaIds: [MEDIA_ID] }))
      .rejects.toBeInstanceOf(NotFoundException);

    const foreign = createHarness();
    foreign.media.find.mockResolvedValue([{ id: MEDIA_ID, uploadedBy: OTHER_ID }]);
    await expect(foreign.service.createCompanyUnit(ADMIN_ID, { ...companyInput, mediaIds: [MEDIA_ID] }))
      .rejects.toBeInstanceOf(ForbiddenException);

    const duplicate = createHarness();
    await expect(duplicate.service.createCompanyUnit(ADMIN_ID, {
      ...companyInput,
      mediaIds: [MEDIA_ID, MEDIA_ID],
    })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(duplicate.units.save).not.toHaveBeenCalled();
  });

  it('replaces company unit media and can clear it', async () => {
    const replaced = createHarness();
    replaced.units.findOne.mockResolvedValue({ id: UNIT_ID, ownershipType: 'COMPANY_OWNED' });
    replaced.media.find.mockResolvedValue([{ id: MEDIA_ID, uploadedBy: ADMIN_ID }]);
    replaced.unitMedia.find.mockResolvedValue([{ unitId: UNIT_ID, mediaId: MEDIA_ID, sortOrder: 0 }]);
    const updated = await replaced.service.replaceCompanyMedia(ADMIN_ID, UNIT_ID, { mediaIds: [MEDIA_ID] });
    expect(replaced.unitMedia.delete).toHaveBeenCalledWith({ unitId: UNIT_ID });
    expect(updated.media).toEqual([{ id: MEDIA_ID, url: `/api/v1/media/${MEDIA_ID}` }]);

    const cleared = createHarness();
    cleared.units.findOne.mockResolvedValue({ id: UNIT_ID, ownershipType: 'COMPANY_OWNED' });
    const empty = await cleared.service.replaceCompanyMedia(ADMIN_ID, UNIT_ID, { mediaIds: [] });
    expect(cleared.unitMedia.delete).toHaveBeenCalledWith({ unitId: UNIT_ID });
    expect(cleared.unitMedia.save).not.toHaveBeenCalled();
    expect(empty.media).toEqual([]);
  });

  it('rejects media changes for a missing or provider-owned unit', async () => {
    const missing = createHarness();
    missing.units.findOne.mockResolvedValue(null);
    await expect(missing.service.replaceCompanyMedia(ADMIN_ID, UNIT_ID, { mediaIds: [] }))
      .rejects.toBeInstanceOf(NotFoundException);

    const providerOwned = createHarness();
    providerOwned.units.findOne.mockResolvedValue({ id: UNIT_ID, ownershipType: 'PROVIDER_OWNED' });
    await expect(providerOwned.service.replaceCompanyMedia(ADMIN_ID, UNIT_ID, { mediaIds: [] }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('keeps company unit media changes limited to admins', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);
    const context = (roles: string[]) => ({
      getHandler: () => AdminUnitsController.prototype.replaceMedia,
      getClass: () => AdminUnitsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { roles } }) }),
    }) as never;
    expect(reflector.get(ROLES_KEY, AdminUnitsController)).toEqual(['ADMIN']);
    expect(guard.canActivate(context(['ADMIN']))).toBe(true);
    expect(() => guard.canActivate(context(['CLIENT']))).toThrow(ForbiddenException);
  });
});
