import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  CursorQueryDto,
  encodeCursor,
  parseCursor,
} from '../../../../common/pagination/cursor-pagination';

export interface OwnerPayoutRow {
  id: string;
  amount: string;
  currency: string;
  payoutMethod: string | null;
  status: string;
  paymentReference: string | null;
  createdAt: Date;
}

@Injectable()
export class OwnerDashboardService {
  constructor(private readonly dataSource: DataSource) {}

  async getEarnings(userId: string, query: CursorQueryDto) {
    const summaryRows = await this.dataSource.query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE status = 'PENDING'), 0)::text AS pending,
         COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0)::text AS approved,
         COALESCE(SUM(amount) FILTER (WHERE status = 'PROCESSING'), 0)::text AS processing,
         COALESCE(SUM(amount) FILTER (WHERE status = 'PAID'), 0)::text AS paid,
         COALESCE(SUM(amount) FILTER (WHERE status = 'FAILED'), 0)::text AS failed
       FROM payouts
       WHERE owner_user_id = $1`,
      [userId],
    ) as Array<Record<string, string>>;
    const cursor = parseCursor(query.cursor);
    const parameters: unknown[] = [userId];
    let cursorSql = '';
    if (cursor) {
      const [anchor] = await this.dataSource.query<Array<{ createdAt: Date }>>(
        'SELECT created_at AS "createdAt" FROM payouts WHERE owner_user_id = $1 AND id = $2',
        [userId, cursor.id],
      );
      if (!anchor || anchor.createdAt.getTime() !== cursor.createdAt.getTime()) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'The pagination cursor is invalid.' });
      }
      parameters.push(cursor.id);
      cursorSql = `AND (p.created_at, p.id) < (
        SELECT anchor.created_at, anchor.id FROM payouts anchor WHERE anchor.owner_user_id = $1 AND anchor.id = $2
      )`;
    }
    parameters.push(query.pageSize + 1);
    const rows = await this.dataSource.query(
      `SELECT
         p.id,
         p.amount::text AS amount,
         p.currency,
         p.payout_method AS "payoutMethod",
         p.status::text AS status,
         p.payment_reference AS "paymentReference",
         p.created_at AS "createdAt"
       FROM payouts p
       WHERE p.owner_user_id = $1 ${cursorSql}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${parameters.length}`,
      parameters,
    ) as OwnerPayoutRow[];
    const hasMore = rows.length > query.pageSize;
    const items = hasMore ? rows.slice(0, query.pageSize) : rows;
    return {
      totals: summaryRows[0],
      payouts: items,
      nextCursor: hasMore && items.length
        ? encodeCursor(items[items.length - 1])
        : null,
    };
  }
}
