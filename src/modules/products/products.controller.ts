import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../auth/auth.decorators';
import { CursorQueryDto } from '../../common/pagination/cursor-pagination';
import {
  CreateProductDto,
  CreateVariantDto,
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

  @Public()
  @Get(':productId')
  getProduct(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.products.getProduct(productId);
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
