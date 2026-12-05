import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/auth.decorators';
import { StatisticsController } from './controllers/statistics.controller';
import { StatisticsService } from './services/statistics.service';

describe('StatisticsService', () => {
  function fixture(statuses: Array<{ status: string; count: number }>) {
    const hasRentals = statuses.some(({ status }) => status !== 'CANCELLED');
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('FROM users')) return [{ count: 4 }];
      if (sql.includes('FROM units')) return [{ count: 2 }];
      if (sql === 'SELECT status, count(*)::int AS count FROM orders GROUP BY status ORDER BY status') return statuses;
      if (sql.includes('SUM(rental_total)')) return [{ rentalRevenue: hasRentals ? '300.00' : '0' }];
      if (sql.includes('platform_commission')) return [{ platformCommission: hasRentals ? '45.00' : '0' }];
      if (sql.includes('GROUP BY item.unit_id')) return hasRentals ? [{ unitId: 'unit-1', title: 'Drill', rentalCount: 3 }] : [];
      if (sql.includes("target_type = 'TOOL'")) return [{ averageRating: '4.50', reviewCount: 2 }];
      throw new Error(sql);
    });
    return { query, service: new StatisticsService({ query } as never) };
  }

  it('derives dashboard totals from grouped statuses without a separate count query', async () => {
    const statuses = [{ status: 'CLOSED', count: 3 }, { status: 'CANCELLED', count: 1 }];
    const { query, service } = fixture(statuses);
    const summary = await service.summary();
    expect(query).toHaveBeenCalledTimes(7);
    expect(query).not.toHaveBeenCalledWith('SELECT count(*)::int AS count FROM orders');
    expect(summary).toEqual({
      currency: 'SYP',
      totalUsers: 4,
      publicUnits: 2,
      totalOrders: 4,
      ordersByStatus: statuses,
      rentalRevenue: '300.00',
      platformCommission: '45.00',
      mostRentedUnits: [{ unitId: 'unit-1', title: 'Drill', rentalCount: 3 }],
      averageUnitRating: '4.50',
      unitReviewCount: 2,
    });
    const queries = query.mock.calls.map(([sql]) => sql);
    const publicUnits = queries.find((sql) => sql.includes('FROM units'));
    expect(publicUnits).toContain("approval_status = 'APPROVED'");
    expect(publicUnits).toContain("operational_status = 'ACTIVE'");
    expect(publicUnits).toContain("shipment_status = 'RECEIVED'");
    expect(publicUnits).toContain('variant.is_active AND product.is_active AND category.is_active');
    const rental = queries.find((sql) => sql.includes('SUM(rental_total)'))!;
    expect(rental).toContain("status <> 'CANCELLED'");
    expect(rental).not.toContain('order_items');
    const commission = queries.find((sql) => sql.includes('platform_commission'))!;
    expect(commission).toContain('order_items');
    expect(commission).toContain("ord.status <> 'CANCELLED'");
    expect(commission).not.toContain('rental_total');
  });

  it.each([
    { name: 'empty', statuses: [], total: 0 },
    { name: 'all cancelled', statuses: [{ status: 'CANCELLED', count: 3 }], total: 3 },
  ])('returns the correct total when orders are $name', async ({ statuses, total }) => {
    const { query, service } = fixture(statuses);
    await expect(service.summary()).resolves.toMatchObject({
      totalOrders: total,
      ordersByStatus: statuses,
      rentalRevenue: '0',
      platformCommission: '0',
      mostRentedUnits: [],
    });
    expect(query).toHaveBeenCalledTimes(7);
  });

  it('limits the statistics endpoint to admins', () => {
    expect(new Reflector().get<string[]>(ROLES_KEY, StatisticsController)).toEqual(['ADMIN', 'SUPER_ADMIN']);
  });
});
