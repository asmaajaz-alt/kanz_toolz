import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../../common/pagination/cursor-pagination';
import { Roles } from '../../../auth/auth.decorators';
import {
  CreateAdminAccountDto,
  SetAdminAccountStatusDto,
  UpdateAdminAccountDto,
} from '../dto/admin-account.dto';
import { AdminAccountsService } from '../services/admin-accounts.service';

@ApiTags('Super Admin / Admin accounts')
@ApiBearerAuth()
@Controller({ path: 'super-admin/admins', version: '1' })
@Roles('SUPER_ADMIN')
export class AdminAccountsController {
  constructor(private readonly admins: AdminAccountsService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.admins.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'Provision an active Admin account without registration OTP' })
  create(@Body() input: CreateAdminAccountDto) {
    return this.admins.create(input);
  }

  @Get(':adminId')
  get(@Param('adminId', ParseUUIDPipe) adminId: string) {
    return this.admins.get(adminId);
  }

  @Patch(':adminId')
  update(
    @Param('adminId', ParseUUIDPipe) adminId: string,
    @Body() input: UpdateAdminAccountDto,
  ) {
    return this.admins.update(adminId, input);
  }

  @Patch(':adminId/status')
  setStatus(
    @Param('adminId', ParseUUIDPipe) adminId: string,
    @Body() input: SetAdminAccountStatusDto,
  ) {
    return this.admins.setStatus(adminId, input);
  }

  @Delete(':adminId')
  remove(@Param('adminId', ParseUUIDPipe) adminId: string) {
    return this.admins.remove(adminId);
  }
}
