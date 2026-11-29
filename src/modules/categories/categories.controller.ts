import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import {
  CreateCategoryRequestDto,
  ReviewCategoryRequestDto,
} from './dto/category.dto';
import { CategoriesService } from './categories.service';

@ApiTags('Categories')
@ApiBearerAuth()
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.categories.listCategories(query);
  }

  @Get('requests/mine')
  listOwnRequests(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.categories.listOwnRequests(user.sub, query);
  }

  @Post('requests')
  createRequest(@CurrentUser() user: AccessTokenPayload, @Body() input: CreateCategoryRequestDto) {
    return this.categories.createRequest(user.sub, input);
  }

  @Get('requests/mine/:requestId')
  getOwnRequest(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId') requestId: string,
  ) {
    return this.categories.getOwnRequest(user.sub, requestId);
  }
}

@ApiTags('Admin / Categories')
@ApiBearerAuth()
@Controller({ path: 'admin/categories/requests', version: '1' })
@Roles('ADMIN')
export class AdminCategoryRequestsController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.categories.listPendingRequests(query);
  }

  @Patch(':requestId/review')
  review(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId') requestId: string,
    @Body() input: ReviewCategoryRequestDto,
  ) {
    return this.categories.reviewRequest(user.sub, requestId, input);
  }
}
