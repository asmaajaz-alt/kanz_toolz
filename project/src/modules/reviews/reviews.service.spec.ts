import { ConflictException, NotFoundException } from '@nestjs/common';
import { validateSync } from 'class-validator';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Reflector } from '@nestjs/core';
import { PUBLIC_KEY, ROLES_KEY } from '../auth/auth.decorators';
import { CreateToolReviewDto } from './dto/review.dto';
import { ReviewsController } from './controllers/reviews.controller';
import { ReviewsService } from './services/reviews.service';

describe('ReviewsService', () => {
  const reviewId = '11111111-1111-4111-8111-111111111111';

  function create(row?: { userId: string; status: string; unitId: string } | null, options?: { exists?: boolean; duplicate?: boolean }) {
    const reviews = {
      existsBy: jest.fn().mockResolvedValue(options?.exists ?? false),
      create: jest.fn((value: unknown) => value),
      save: jest.fn(async (value: Record<string, unknown>) => {
        if (options?.duplicate) throw Object.assign(new Error('duplicate'), { code: '23505' });
        return { ...value, id: reviewId, createdAt: new Date('2026-01-03T00:00:00.000Z') };
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };
    const manager = {
      query: jest.fn().mockResolvedValue(row ? [row] : []),
      getRepository: jest.fn(() => reviews),
    };
    const dataSource = {
      transaction: jest.fn((work: (value: typeof manager) => unknown) => work(manager)),
      query: jest.fn().mockResolvedValue(row ? [1] : []),
    };
    const activity = { record: jest.fn() };
    return { service: new ReviewsService(dataSource as never, reviews as never, activity as never), reviews, activity };
  }

  it('stores one TOOL review for the customer’s closed order item', async () => {
    const { service, activity } = create({ userId: 'user-1', status: 'CLOSED', unitId: 'unit-1' });
    const saved = await service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 5 });
    expect(saved).toMatchObject({ unitId: 'unit-1', rating: 5, comment: null, orderItemId: 'item-1' });
    expect(activity.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actorId: 'user-1', action: 'REVIEW_CREATED', entityType: 'review', entityId: reviewId,
    }));
  });

  it('keeps the comment optional and accepts only ratings from 1 to 5', () => {
    const missing = Object.assign(new CreateToolReviewDto(), { unitId: '11111111-1111-4111-8111-111111111111', rating: 4 });
    const low = Object.assign(new CreateToolReviewDto(), { unitId: missing.unitId, rating: 0 });
    const high = Object.assign(new CreateToolReviewDto(), { unitId: missing.unitId, rating: 6 });
    expect(validateSync(missing)).toHaveLength(0);
    expect(validateSync(low).length).toBeGreaterThan(0);
    expect(validateSync(high).length).toBeGreaterThan(0);
  });

  it('rejects another customer, a unit mismatch, an open order, and a duplicate', async () => {
    const other = create({ userId: 'user-2', status: 'CLOSED', unitId: 'unit-1' });
    await expect(other.service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 4 }))
      .rejects.toBeInstanceOf(NotFoundException);
    const mismatch = create({ userId: 'user-1', status: 'CLOSED', unitId: 'unit-2' });
    await expect(mismatch.service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 4 }))
      .rejects.toMatchObject({ message: 'REVIEW_UNIT_MISMATCH' });
    const open = create({ userId: 'user-1', status: 'RECEIVED', unitId: 'unit-1' });
    await expect(open.service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 4 }))
      .rejects.toMatchObject({ message: 'ORDER_NOT_REVIEWABLE' });
    const duplicate = create({ userId: 'user-1', status: 'CLOSED', unitId: 'unit-1' }, { exists: true });
    await expect(duplicate.service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 4 }))
      .rejects.toBeInstanceOf(ConflictException);
    const raced = create({ userId: 'user-1', status: 'CLOSED', unitId: 'unit-1' }, { duplicate: true });
    await expect(raced.service.create('user-1', 'order-1', 'item-1', { unitId: 'unit-1', rating: 4 }))
      .rejects.toMatchObject({ message: 'REVIEW_ALREADY_EXISTS' });
  });

  it('reads TOOL reviews only and does not require a review to close an order', async () => {
    const { service, reviews } = create({ userId: 'user-1', status: 'CLOSED', unitId: 'unit-1' });
    await service.listMine('user-1', { pageSize: 25 });
    const where = reviews.createQueryBuilder.mock.results[0].value.where.mock.calls[0];
    expect(where[0]).toContain("review.target_type = :target");
    expect(where[1]).toMatchObject({ target: 'TOOL' });
    const lifecycle = readFileSync(join(process.cwd(), 'project/src/database/migrations/1910000000000-automatic-order-lifecycle.ts'), 'utf8');
    expect(lifecycle.includes('reviews')).toBe(false);
  });

  it('publishes unit reviews and keeps owner reviews off the public route', () => {
    const reflector = new Reflector();
    expect(reflector.get(ROLES_KEY, ReviewsController.prototype.create)).toEqual(['CLIENT']);
    expect(reflector.get(PUBLIC_KEY, ReviewsController.prototype.forUnit)).toBe(true);
    expect(reflector.get(ROLES_KEY, ReviewsController.prototype.forUnit)).toBeUndefined();
  });
});
