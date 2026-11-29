import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import {
  CreateCategoryDto,
  CreateCategoryRequestDto,
  ReviewCategoryRequestDto,
  UpdateCategoryDto,
} from './dto/category.dto';
import { CategoriesService } from './categories.service';

@ApiTags('Categories')
@ApiBearerAuth()
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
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

  @Public()
  @Get(':categoryId')
  getCategory(@Param('categoryId', ParseUUIDPipe) categoryId: string) {
    return this.categories.getCategory(categoryId);
  }
}

@ApiTags('Admin / Categories')
@ApiBearerAuth()
@Controller({ path: 'admin/categories/requests', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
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

@ApiTags('Admin / Categories')
@ApiBearerAuth()
@Controller({ path: 'admin/categories', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.categories.listAllCategories(query);
  }

  @Post()
  create(@Body() input: CreateCategoryDto) {
    return this.categories.createCategory(input);
  }

  @Patch(':categoryId')
  update(
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body() input: UpdateCategoryDto,
  ) {
    return this.categories.updateCategory(categoryId, input);
  }
}
