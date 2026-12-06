import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../../common/pagination/cursor-pagination';
import { Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import {
  CreateUnitDto,
  CreateCompanyUnitDto,
  ReplaceUnitMediaDto,
  RequestUnitPriceDto,
  ReviewUnitDto,
  ReviewUnitPriceDto,
  UpdateUnitDto,
} from '../dto/unit.dto';
import { UnitsService } from '../services/units.service';

@ApiTags('Units')
@ApiBearerAuth()
@Controller({ path: 'units', version: '1' })
@Roles('CLIENT')
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get()
  listAvailable(@Query() query: CursorQueryDto) {
    return this.units.listAvailable(query);
  }

  @Get('mine')
  listMine(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.units.listMine(user.sub, query);
  }

  @Post()
  create(@CurrentUser() user: AccessTokenPayload, @Body() input: CreateUnitDto) {
    return this.units.create(user.sub, input);
  }

  @Get(':unitId')
  getById(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
  ) {
    return this.units.getById(user.sub, unitId);
  }

  @Patch(':unitId')
  update(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
    @Body() input: UpdateUnitDto,
  ) {
    return this.units.update(user.sub, unitId, input);
  }

  @Delete(':unitId')
  retire(@CurrentUser() user: AccessTokenPayload, @Param('unitId', ParseUUIDPipe) unitId: string) {
    return this.units.retire(user.sub, unitId);
  }

  @Post(':unitId/price-reviews')
  requestPriceChange(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
    @Body() input: RequestUnitPriceDto,
  ) {
    return this.units.requestPriceChange(user.sub, unitId, input);
  }
}

@ApiTags('Admin / Units')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
@Roles('ADMIN')
export class AdminUnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get('units/pending')
  listPending(@Query() query: CursorQueryDto) {
    return this.units.listPending(query);
  }

  @Patch('units/:unitId/review')
  reviewListing(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
    @Body() input: ReviewUnitDto,
  ) {
    return this.units.reviewListing(user.sub, unitId, input);
  }

  @Post('units/company')
  @ApiOperation({
    summary: 'Create a company-owned unit',
    description: 'Optional mediaIds link images already uploaded by this admin. Omitting the field creates the unit without images.',
  })
  createCompanyUnit(
    @CurrentUser() user: AccessTokenPayload,
    @Body() input: CreateCompanyUnitDto,
  ) {
    return this.units.createCompanyUnit(user.sub, input);
  }

  @Patch('units/:unitId/media')
  @ApiOperation({
    summary: 'Replace images on a company-owned unit',
    description: 'Replaces the unit media links. An empty mediaIds array removes every association. Images remain optional.',
  })
  replaceMedia(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
    @Body() input: ReplaceUnitMediaDto,
  ) {
    return this.units.replaceCompanyMedia(user.sub, unitId, input);
  }

  @Patch('units/:unitId/shipment/in-transit')
  markInTransit(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
  ) {
    return this.units.markInTransit(user.sub, unitId);
  }

  @Patch('units/:unitId/receive')
  receiveUnit(
    @CurrentUser() user: AccessTokenPayload,
    @Param('unitId', ParseUUIDPipe) unitId: string,
  ) {
    return this.units.receiveUnit(user.sub, unitId);
  }

  @Get('unit-price-reviews')
  listPendingPriceRequests(@Query() query: CursorQueryDto) {
    return this.units.listPendingPriceRequests(query);
  }

  @Patch('unit-price-reviews/:requestId')
  reviewPriceRequest(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() input: ReviewUnitPriceDto,
  ) {
    return this.units.reviewPriceRequest(user.sub, requestId, input);
  }
}
