import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const publicUnitWhere = `
  unit.approval_status = 'APPROVED'
  AND unit.operational_status = 'ACTIVE'
  AND unit.shipment_status = 'RECEIVED'
  AND variant.is_active AND product.is_active AND category.is_active
`;

@Injectable()
export class StatisticsService {
  constructor(private readonly dataSource: DataSource) {}

  async summary() {
    const [users] = await this.dataSource.query<Array<{ count: number }>>(
      'SELECT count(*)::int AS count FROM users WHERE deleted_at IS NULL',
    );
    const [units] = await this.dataSource.query<Array<{ count: number }>>(`
      SELECT count(*)::int AS count
      FROM units unit
      JOIN product_variants variant ON variant.id = unit.variant_id
      JOIN products product ON product.id = variant.product_id
      JOIN categories category ON category.id = product.category_id
      WHERE ${publicUnitWhere}
    `);
    const statuses = await this.dataSource.query<Array<{ status: string; count: number }>>(
      'SELECT status, count(*)::int AS count FROM orders GROUP BY status ORDER BY status',
    );
    const [orders] = await this.dataSource.query<Array<{ count: number }>>(
      'SELECT count(*)::int AS count FROM orders',
    );
    const [rental] = await this.dataSource.query<Array<{ rentalRevenue: string }>>(`
      SELECT COALESCE(SUM(rental_total), 0)::text AS "rentalRevenue"
      FROM orders WHERE status <> 'CANCELLED'
    `);
    const [commission] = await this.dataSource.query<Array<{ platformCommission: string }>>(`
      SELECT COALESCE(SUM(item.platform_commission), 0)::text AS "platformCommission"
      FROM order_items item
      JOIN order_lines line ON line.id = item.order_line_id
      JOIN orders ord ON ord.id = line.order_id
      WHERE ord.status <> 'CANCELLED'
    `);
    const mostRentedUnits = await this.dataSource.query<Array<{ unitId: string; title: string; rentalCount: number }>>(`
      SELECT item.unit_id AS "unitId", unit.title, count(*)::int AS "rentalCount"
      FROM order_items item
      JOIN order_lines line ON line.id = item.order_line_id
      JOIN orders ord ON ord.id = line.order_id
      JOIN units unit ON unit.id = item.unit_id
      WHERE ord.status <> 'CANCELLED'
      GROUP BY item.unit_id, unit.title
      ORDER BY count(*) DESC, item.unit_id ASC
      LIMIT 5
    `);
    const [rating] = await this.dataSource.query<Array<{ averageRating: string | null; reviewCount: number }>>(`
      SELECT ROUND(AVG(rating)::numeric, 2)::text AS "averageRating", count(*)::int AS "reviewCount"
      FROM reviews WHERE target_type = 'TOOL'
    `);
    return {
      currency: 'SYP',
      totalUsers: users?.count ?? 0,
      publicUnits: units?.count ?? 0,
      totalOrders: orders?.count ?? 0,
      ordersByStatus: statuses,
      rentalRevenue: rental?.rentalRevenue ?? '0.00',
      platformCommission: commission?.platformCommission ?? '0.00',
      mostRentedUnits,
      averageUnitRating: rating?.averageRating,
      unitReviewCount: rating?.reviewCount ?? 0,
    };
  }
}
