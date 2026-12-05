import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CursorQueryDto } from '../../../common/pagination/cursor-pagination';
import { Public, Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { CreateToolReviewDto } from '../dto/review.dto';
import { ReviewsService } from '../services/reviews.service';

@ApiTags('Reviews')
@Controller({ version: '1' })
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('orders/:orderId/items/:orderItemId/reviews')
  @ApiBearerAuth()
  @Roles('CLIENT')
  @ApiOperation({
    summary: 'Review a rented unit after the order is closed',
    description: 'Optional. Rating is 1 to 5 and comment may be omitted. Only a TOOL review of the customer’s own order item is accepted.',
  })
  @ApiCreatedResponse({ description: 'Stored unit review. Owner reviews are not accepted.' })
  create(
    @CurrentUser() user: AccessTokenPayload,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @Body() input: CreateToolReviewDto,
  ) {
    return this.reviews.create(user.sub, orderId, orderItemId, input);
  }

  @Get('account/reviews')
  @ApiBearerAuth()
  @Roles('CLIENT')
  @ApiOperation({ summary: 'List the authenticated customer’s unit reviews' })
  mine(@CurrentUser() user: AccessTokenPayload, @Query() query: CursorQueryDto) {
    return this.reviews.listMine(user.sub, query);
  }

  @Get('units/:unitId/reviews')
  @Public()
  @ApiOperation({ summary: 'List public unit reviews for a publicly listed unit' })
  @ApiOkResponse({ description: 'TOOL reviews only. Includes averageRating and reviewCount.' })
  forUnit(@Param('unitId', ParseUUIDPipe) unitId: string, @Query() query: CursorQueryDto) {
    return this.reviews.listForUnit(unitId, query);
  }
}
