import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/auth.decorators';
import { StatisticsService } from '../services/statistics.service';

@ApiTags('Admin / Statistics')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller({ path: 'admin/statistics', version: '1' })
export class StatisticsController {
  constructor(private readonly statistics: StatisticsService) {}

  @Get()
  @ApiOperation({
    summary: 'Read admin dashboard totals',
    description: 'Public units use the catalog visibility rules. Rental revenue is orders.rental_total. Commission is order_items.platform_commission. Cancelled orders are excluded from both money totals.',
  })
  @ApiOkResponse({ description: 'SYP totals, order status counts, top rented units, and the average TOOL rating.' })
  summary() {
    return this.statistics.summary();
  }
}
