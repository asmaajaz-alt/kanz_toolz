import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../../common/pagination/cursor-pagination';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { Roles } from '../../../auth/auth.decorators';
import { AccessTokenPayload } from '../../../auth/interfaces';
import { OwnerDashboardService } from '../services/owner-dashboard.service';
import { ownerEarnings, PayoutOperation, PayoutPagination } from '../../../finance/payout.openapi';

@ApiTags('Owner')
@ApiBearerAuth()
@Controller({ path: 'owner', version: '1' })
@Roles('CLIENT')
export class OwnerDashboardController {
  constructor(private readonly dashboard: OwnerDashboardService) {}

  @Get('earnings')
  @PayoutPagination()
  @PayoutOperation('Read the authenticated client’s own aggregate payouts and history', ownerEarnings)
  earnings(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.dashboard.getEarnings(user.sub, query);
  }
}
