import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/auth.decorators';
import { StatisticsController } from './statistics.controller';
import { StatisticsService } from './statistics.service';

describe('StatisticsService', () => {
  it('calculates dashboard totals from live domain rows', async () => {
    const queries: string[] = [];
    const dataSource = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM users')) return [{ count: 4 }];
        if (sql.includes('FROM units')) return [{ count: 2 }];
        if (sql.includes('GROUP BY status')) return [{ status: 'CLOSED', count: 3 }, { status: 'CANCELLED', count: 1 }];
        if (sql.includes('count(*)::int AS count FROM orders')) return [{ count: 4 }];
        if (sql.includes('SUM(rental_total)')) return [{ rentalRevenue: '300.00' }];
        if (sql.includes('platform_commission')) return [{ platformCommission: '45.00' }];
        if (sql.includes('GROUP BY item.unit_id')) return [{ unitId: 'unit-1', title: 'Drill', rentalCount: 3 }];
        if (sql.includes("target_type = 'TOOL'")) return [{ averageRating: '4.50', reviewCount: 2 }];
        throw new Error(sql);
      }),
    };
    const summary = await new StatisticsService(dataSource as never).summary();
    expect(summary).toEqual({
      currency: 'SYP',
      totalUsers: 4,
      publicUnits: 2,
      totalOrders: 4,
      ordersByStatus: [{ status: 'CLOSED', count: 3 }, { status: 'CANCELLED', count: 1 }],
      rentalRevenue: '300.00',
      platformCommission: '45.00',
      mostRentedUnits: [{ unitId: 'unit-1', title: 'Drill', rentalCount: 3 }],
      averageUnitRating: '4.50',
      unitReviewCount: 2,
    });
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

  it('limits the statistics endpoint to admins', () => {
    expect(new Reflector().get<string[]>(ROLES_KEY, StatisticsController)).toEqual(['ADMIN', 'SUPER_ADMIN']);
  });
});
