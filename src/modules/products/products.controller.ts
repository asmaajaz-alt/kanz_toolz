import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import { CreateProductRequestDto, ReviewProductRequestDto } from './dto/product.dto';
import { ProductsService } from './products.service';

@ApiTags('Products')
@ApiBearerAuth()
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: CursorQueryDto, @Query('categoryId') categoryId?: string) {
    return this.products.listProducts(query, categoryId);
  }

  @Get('requests/mine')
  listOwnRequests(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.products.listOwnRequests(user.sub, query);
  }

  @Post('requests')
  createRequest(@CurrentUser() user: AccessTokenPayload, @Body() input: CreateProductRequestDto) {
    return this.products.createRequest(user.sub, input);
  }

  @Get('requests/mine/:requestId')
  getOwnRequest(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId') requestId: string,
  ) {
    return this.products.getOwnRequest(user.sub, requestId);
  }

  @Get(':productId')
  getProduct(@Param('productId') productId: string) {
    return this.products.getProduct(productId);
  }
}

@ApiTags('Admin / Products')
@ApiBearerAuth()
@Controller({ path: 'admin/products/requests', version: '1' })
@Roles('ADMIN')
export class AdminProductRequestsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.products.listPendingRequests(query);
  }

  @Patch(':requestId/review')
  review(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId') requestId: string,
    @Body() input: ReviewProductRequestDto,
  ) {
    return this.products.reviewRequest(user.sub, requestId, input);
  }
}
