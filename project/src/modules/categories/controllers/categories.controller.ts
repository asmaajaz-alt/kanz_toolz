import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../../auth/auth.decorators';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { CreateCategoryDto, UpdateCategoryDto } from '../dto/category.dto';
import { CategoriesService } from '../services/categories.service';

@ApiTags('Categories')
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.categories.listCategories(query);
  }

  @Public()
  @Get(':categoryId')
  getCategory(@Param('categoryId', ParseUUIDPipe) categoryId: string) {
    return this.categories.getCategory(categoryId);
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
