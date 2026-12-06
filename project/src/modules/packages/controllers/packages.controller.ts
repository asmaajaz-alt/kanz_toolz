import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { Public, Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { CreatePackageDto, PackageItemInput, UpdatePackageDto, UpdatePackageItemDto } from '../dto/package.dto';
import { PackagesService } from '../services/packages.service';

@ApiTags('Packages')
@Controller({ path: 'packages', version: '1' })
export class PackagesController {
  constructor(private readonly packages: PackagesService) {}

  @Public()
  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.packages.listCurated(query);
  }

  @Public()
  @Get(':packageId')
  get(@Param('packageId', ParseUUIDPipe) packageId: string) {
    return this.packages.getCurated(packageId);
  }
}

@ApiTags('Admin / Packages')
@ApiBearerAuth()
@Controller({ path: 'admin/packages', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminPackagesController {
  constructor(private readonly packages: PackagesService) {}

  @Get()
  list(@Query() query: CursorQueryDto) {
    return this.packages.listManaged(query);
  }

  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() input: CreatePackageDto) {
    return this.packages.createCurated(user.sub, input);
  }

  @Patch(':packageId')
  update(
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body() input: UpdatePackageDto,
  ) {
    return this.packages.updateCurated(packageId, input);
  }

  @Post(':packageId/items')
  addItem(
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body() input: PackageItemInput,
  ) {
    return this.packages.addCuratedItem(packageId, input);
  }

  @Patch(':packageId/items/:itemId')
  updateItem(
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() input: UpdatePackageItemDto,
  ) {
    return this.packages.updateCuratedItem(packageId, itemId, input);
  }

  @Delete(':packageId/items/:itemId')
  removeItem(
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.packages.removeCuratedItem(packageId, itemId);
  }
}

@ApiTags('Account / Packages')
@ApiBearerAuth()
@Controller({ path: 'account/packages', version: '1' })
@Roles('CLIENT')
export class CustomPackagesController {
  constructor(private readonly packages: PackagesService) {}

  @Get()
  list(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.packages.listCustom(user.sub, query);
  }

  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() input: CreatePackageDto) {
    return this.packages.createCustom(user.sub, input);
  }

  @Get(':packageId')
  get(
    @CurrentUser() user: AccessTokenPayload,
    @Param('packageId', ParseUUIDPipe) packageId: string,
  ) {
    return this.packages.getCustom(user.sub, packageId);
  }

  @Patch(':packageId')
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body() input: UpdatePackageDto,
  ) {
    return this.packages.updateCustom(user.sub, packageId, input);
  }

  @Post(':packageId/items')
  addItem(
    @CurrentUser() user: AccessTokenPayload,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Body() input: PackageItemInput,
  ) {
    return this.packages.addCustomItem(user.sub, packageId, input);
  }

  @Patch(':packageId/items/:itemId')
  updateItem(
    @CurrentUser() user: AccessTokenPayload,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() input: UpdatePackageItemDto,
  ) {
    return this.packages.updateCustomItem(user.sub, packageId, itemId, input);
  }

  @Delete(':packageId/items/:itemId')
  removeItem(
    @CurrentUser() user: AccessTokenPayload,
    @Param('packageId', ParseUUIDPipe) packageId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.packages.removeCustomItem(user.sub, packageId, itemId);
  }
}
