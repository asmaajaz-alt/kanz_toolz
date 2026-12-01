import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/auth.decorators';
import { CurrentUser } from '../auth/current-user.decorator';
import { AccessTokenPayload } from '../auth/interfaces';
import { QuotesService } from './quotes.service';

@ApiTags('Quotes')
@ApiBearerAuth()
@Controller({ path: 'quotes', version: '1' })
@Roles('CLIENT')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a rental quote from the current cart',
    description: 'Snapshots server-side rental, insurance, delivery, and technician amounts for the selected units. It does not create an order, payment, or booking.',
  })
  create(@CurrentUser() user: AccessTokenPayload) {
    return this.quotes.create(user.sub);
  }

  @Get(':quoteId')
  @ApiOperation({ summary: 'Read a rental quote owned by the current client' })
  get(
    @CurrentUser() user: AccessTokenPayload,
    @Param('quoteId', ParseUUIDPipe) quoteId: string,
  ) {
    return this.quotes.get(user.sub, quoteId);
  }
}
