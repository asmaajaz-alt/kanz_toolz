import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { CursorQueryDto, cursorPage, cursorPredicate, parseCursor } from '../../../common/pagination/cursor-pagination';
import { ActivityLogsService } from '../../activity-logs/services/activity-logs.service';
import { CreateToolReviewDto } from '../dto/review.dto';
import { ReviewEntity } from '../entities/review.entity';

const publicUnitSql = `
  SELECT 1 FROM units unit
  JOIN product_variants variant ON variant.id = unit.variant_id
  JOIN products product ON product.id = variant.product_id
  JOIN categories category ON category.id = product.category_id
  WHERE unit.id = $1
    AND unit.approval_status = 'APPROVED'
    AND unit.operational_status = 'ACTIVE'
    AND unit.shipment_status = 'RECEIVED'
    AND variant.is_active AND product.is_active AND category.is_active
`;

@Injectable()
export class ReviewsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(ReviewEntity) private readonly reviews: Repository<ReviewEntity>,
    private readonly activity: ActivityLogsService,
  ) {}

  async create(userId: string, orderId: string, orderItemId: string, input: CreateToolReviewDto) {
    return this.dataSource.transaction(async (manager) => {
      const [item] = await manager.query<Array<{ userId: string; status: string; unitId: string }>>(`
        SELECT ord.user_id AS "userId", ord.status, item.unit_id AS "unitId"
        FROM order_items item
        JOIN order_lines line ON line.id = item.order_line_id
        JOIN orders ord ON ord.id = line.order_id
        WHERE item.id = $1 AND ord.id = $2
      `, [orderItemId, orderId]);
      if (!item || item.userId !== userId) throw new NotFoundException('ORDER_ITEM_NOT_FOUND');
      if (item.status !== 'CLOSED') throw new ConflictException('ORDER_NOT_REVIEWABLE');
      if (item.unitId !== input.unitId) throw new ConflictException('REVIEW_UNIT_MISMATCH');
      const reviews = manager.getRepository(ReviewEntity);
      if (await reviews.existsBy({ orderItemId, userId, targetType: 'TOOL' })) {
        throw new ConflictException('REVIEW_ALREADY_EXISTS');
      }
      const now = new Date();
      try {
        const saved = await reviews.save(reviews.create({
          orderId,
          orderItemId,
          userId,
          targetType: 'TOOL',
          ownerUserId: null,
          unitId: input.unitId,
          rating: input.rating,
          comment: input.comment?.trim() || null,
          createdAt: now,
        }));
        await this.activity.record(manager, {
          actorId: userId,
          action: 'REVIEW_CREATED',
          entityType: 'review',
          entityId: saved.id,
        });
        return this.present(saved);
      } catch (error) {
        if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
          throw new ConflictException('REVIEW_ALREADY_EXISTS');
        }
        throw error;
      }
    });
  }

  async listMine(userId: string, query: CursorQueryDto) {
    const cursor = parseCursor(query.cursor);
    const builder = this.reviews.createQueryBuilder('review')
      .where('review.user_id = :userId AND review.target_type = :target', { userId, target: 'TOOL' })
      .orderBy('review.createdAt', 'DESC')
      .addOrderBy('review.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('review'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    return { items: page.items.map((review) => this.present(review)), nextCursor: page.nextCursor };
  }

  async listForUnit(unitId: string, query: CursorQueryDto) {
    const [visible] = await this.dataSource.query<Array<{ '?column?': number }>>(publicUnitSql, [unitId]);
    if (!visible) throw new NotFoundException('UNIT_NOT_FOUND');
    const cursor = parseCursor(query.cursor);
    const builder = this.reviews.createQueryBuilder('review')
      .where('review.unit_id = :unitId AND review.target_type = :target', { unitId, target: 'TOOL' })
      .orderBy('review.createdAt', 'DESC')
      .addOrderBy('review.id', 'DESC')
      .take(query.pageSize + 1);
    if (cursor) {
      builder.andWhere(cursorPredicate('review'), {
        cursorCreatedAt: cursor.createdAt,
        cursorId: cursor.id,
      });
    }
    const page = cursorPage(await builder.getMany(), query.pageSize);
    const [summary] = await this.dataSource.query<Array<{ averageRating: string | null; reviewCount: number }>>(`
      SELECT ROUND(AVG(rating)::numeric, 2)::text AS "averageRating", count(*)::int AS "reviewCount"
      FROM reviews WHERE unit_id = $1 AND target_type = 'TOOL'
    `, [unitId]);
    return {
      averageRating: summary?.averageRating ?? null,
      reviewCount: summary?.reviewCount ?? 0,
      items: page.items.map((review) => this.present(review)),
      nextCursor: page.nextCursor,
    };
  }

  private present(review: ReviewEntity) {
    return {
      id: review.id,
      orderId: review.orderId,
      orderItemId: review.orderItemId,
      unitId: review.unitId,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
    };
  }
}
