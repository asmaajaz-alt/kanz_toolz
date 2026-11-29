import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/auth.decorators';
import { AccessTokenPayload } from '../auth/interfaces';
import { OwnerDashboardService } from './owner-dashboard.service';

@ApiTags('Owner')
@ApiBearerAuth()
@Controller({ path: 'owner', version: '1' })
@Roles('CLIENT')
export class OwnerDashboardController {
  constructor(private readonly dashboard: OwnerDashboardService) {}

  @Get('earnings')
  earnings(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.dashboard.getEarnings(user.sub, query);
  }
}
