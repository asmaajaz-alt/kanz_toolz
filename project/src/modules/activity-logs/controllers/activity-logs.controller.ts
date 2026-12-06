import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { Roles } from '../../auth/auth.decorators';
import { ActivityLogsService } from '../services/activity-logs.service';

@ApiTags('Admin / Activity')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller({ path: 'admin/activity', version: '1' })
export class ActivityLogsController {
  constructor(private readonly activity: ActivityLogsService) {}

  @Get()
  @ApiOperation({ summary: 'List recent successful business activity, newest first' })
  @ApiOkResponse({ description: 'Cursor page of activity records. Pass data.nextCursor to continue.' })
  recent(@Query() query: CursorQueryDto) {
    return this.activity.recent(query);
  }
}
