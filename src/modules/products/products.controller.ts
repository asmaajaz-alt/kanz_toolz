import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import {
  CreateProductDto,
  CreateProductRequestDto,
  CreateVariantDto,
  ReviewProductRequestDto,
  UpdateProductDto,
  UpdateVariantDto,
} from './dto/product.dto';
import { ProductsService } from './products.service';

@ApiTags('Products')
@ApiBearerAuth()
@Controller({ path: 'products', version: '1' })
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Public()
  @Get()
  list(
    @Query() query: CursorQueryDto,
    @Query('categoryId', new ParseUUIDPipe({ optional: true })) categoryId?: string,
  ) {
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

  @Public()
  @Get(':productId')
  getProduct(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.products.getProduct(productId);
  }
}

@ApiTags('Admin / Products')
@ApiBearerAuth()
@Controller({ path: 'admin/products/requests', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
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

@ApiTags('Admin / Products')
@ApiBearerAuth()
@Controller({ path: 'admin/products', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(
    @Query() query: CursorQueryDto,
    @Query('categoryId', new ParseUUIDPipe({ optional: true })) categoryId?: string,
  ) {
    return this.products.listAllProducts(query, categoryId);
  }

  @Post()
  create(@Body() input: CreateProductDto) {
    return this.products.createProduct(input);
  }

  @Get(':productId/variants')
  listVariants(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Query() query: CursorQueryDto,
  ) {
    return this.products.listAllVariants(productId, query);
  }

  @Post(':productId/variants')
  createVariant(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() input: CreateVariantDto,
  ) {
    return this.products.createVariant(productId, input);
  }

  @Patch(':productId')
  update(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() input: UpdateProductDto,
  ) {
    return this.products.updateProduct(productId, input);
  }
}

@ApiTags('Admin / Products')
@ApiBearerAuth()
@Controller({ path: 'admin/variants', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminVariantsController {
  constructor(private readonly products: ProductsService) {}

  @Patch(':variantId')
  update(
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() input: UpdateVariantDto,
  ) {
    return this.products.updateVariant(variantId, input);
  }
}
