import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { DeviceTokenDto } from '../dto/notification.dto';
import { NotificationsService } from '../services/notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Roles('CLIENT', 'ADMIN', 'EMPLOYEE', 'SUPER_ADMIN')
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List the authenticated user notifications, newest first' })
  @ApiOkResponse({ description: 'Page plus unreadCount. Another user cannot read these rows.' })
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.notifications.list(user.sub, query);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark every notification for the authenticated user as read' })
  markAll(@CurrentUser() user: AccessTokenPayload) {
    return this.notifications.markAllRead(user.sub);
  }

  @Patch(':notificationId/read')
  @ApiOperation({ summary: 'Mark one owned notification as read' })
  markOne(
    @CurrentUser() user: AccessTokenPayload,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ) {
    return this.notifications.markRead(user.sub, notificationId);
  }

  @Post('device-tokens')
  @ApiOperation({
    summary: 'Register an FCM Web token',
    description: 'The React app creates the token with the Firebase Web SDK and sends it here. The same token is moved to the current user if it was registered elsewhere.',
  })
  register(@CurrentUser() user: AccessTokenPayload, @Body() input: DeviceTokenDto) {
    return this.notifications.registerToken(user.sub, input.token);
  }

  @Delete('device-tokens')
  @ApiOperation({ summary: 'Remove an FCM Web token owned by the authenticated user' })
  remove(@CurrentUser() user: AccessTokenPayload, @Body() input: DeviceTokenDto) {
    return this.notifications.removeToken(user.sub, input.token);
  }
}
