import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { CartService } from '../services/cart.service';
import { AddCartItemDto, AddCartPackageDto, UpdateCartDto, UpdateCartItemDto } from '../dto/cart.dto';

@ApiTags('Cart')
@ApiBearerAuth()
@Controller({ path: 'cart', version: '1' })
@Roles('CLIENT')
export class CartController {
  constructor(private readonly carts: CartService) {}

  @Get()
  @ApiOperation({ summary: 'Get the current client cart' })
  get(@CurrentUser() user: AccessTokenPayload) {
    return this.carts.get(user.sub);
  }

  @Patch()
  @ApiOperation({
    summary: 'Update the cart technician request',
    description: 'The schema stores at most one technician request per cart. It is kept on the earliest cart line.',
  })
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Body() input: UpdateCartDto,
  ) {
    return this.carts.updateTechnician(user.sub, input);
  }

  @Post('packages')
  @ApiOperation({
    summary: 'Add a package to the cart',
    description: 'The client selects one eligible physical unit for every quantity of each package item. The server prices the selected units and does not book them.',
  })
  addPackage(
    @CurrentUser() user: AccessTokenPayload,
    @Body() input: AddCartPackageDto,
  ) {
    return this.carts.addPackage(user.sub, input);
  }

  @Post('items')
  @ApiOperation({
    summary: 'Add a physical unit to the cart',
    description: 'The client selects the unit and rental period. Prices and quantity are calculated by the server. Adding an item does not book the unit.',
  })
  addItem(
    @CurrentUser() user: AccessTokenPayload,
    @Body() input: AddCartItemDto,
  ) {
    return this.carts.addItem(user.sub, input);
  }

  @Patch('items/:itemId')
  @ApiOperation({ summary: 'Update a cart item rental period or delivery address' })
  updateItem(
    @CurrentUser() user: AccessTokenPayload,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() input: UpdateCartItemDto,
  ) {
    return this.carts.updateItem(user.sub, itemId, input);
  }

  @Delete('items/:itemId')
  @ApiOperation({ summary: 'Remove a cart item' })
  removeItem(
    @CurrentUser() user: AccessTokenPayload,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.carts.removeItem(user.sub, itemId);
  }
}
