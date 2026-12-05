import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../auth/auth.decorators';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../../auth/interfaces';
import {
  CreatePublicationRequestDto,
  ListPublicationRequestsQueryDto,
  ReviewPublicationRequestDto,
} from '../dto/publication-request.dto';
import { PublicationRequestsService } from '../services/publication-requests.service';

@ApiTags('Publication requests')
@ApiBearerAuth()
@Controller({ path: 'publication-requests', version: '1' })
@Roles('CLIENT')
export class PublicationRequestsController {
  constructor(private readonly publications: PublicationRequestsService) {}

  @Post()
  @ApiOperation({
    summary: 'Submit a physical tool for publication',
    description: 'A client submits tool details only. Catalog classification is done by an admin during review.',
  })
  create(@CurrentUser() user: AccessTokenPayload, @Body() input: CreatePublicationRequestDto) {
    return this.publications.create(user.sub, input);
  }

  @Get('mine')
  @ApiOperation({ summary: 'List the current client publication requests' })
  listMine(
    @CurrentUser() user: AccessTokenPayload,
    @Query() query: ListPublicationRequestsQueryDto,
  ) {
    return this.publications.listOwn(user.sub, query);
  }

  @Get('mine/:requestId')
  @ApiOperation({ summary: 'Get one of the current client publication requests' })
  getMine(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ) {
    return this.publications.getOwn(user.sub, requestId);
  }
}

@ApiTags('Admin / Publication requests')
@ApiBearerAuth()
@Controller({ path: 'admin/publication-requests', version: '1' })
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminPublicationRequestsController {
  constructor(private readonly publications: PublicationRequestsService) {}

  @Get()
  @ApiOperation({ summary: 'List publication requests' })
  list(@Query() query: ListPublicationRequestsQueryDto) {
    return this.publications.list(query);
  }

  @Get(':requestId')
  @ApiOperation({ summary: 'Get a publication request' })
  get(@Param('requestId', ParseUUIDPipe) requestId: string) {
    return this.publications.get(requestId);
  }

  @Patch(':requestId/review')
  @ApiOperation({
    summary: 'Approve or reject a publication request',
    description: 'Approval selects or creates the category, product, and variant, then creates one provider-owned unit in the same transaction. The unit remains unavailable until the existing shipment receipt flow is completed.',
  })
  review(
    @CurrentUser() user: AccessTokenPayload,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() input: ReviewPublicationRequestDto,
  ) {
    return this.publications.review(user.sub, requestId, input);
  }
}
