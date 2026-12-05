import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/auth.decorators';
import { CurrentUser } from '../../auth/current-user.decorator';
import { AccessTokenPayload } from '../../auth/interfaces';
import { AvailabilityService } from '../services/availability.service';
import { CheckAvailabilityDto } from '../dto/availability.dto';

@ApiTags('Availability')
@ApiBearerAuth()
@Controller({ path: 'availability', version: '1' })
@Roles('CLIENT')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Post('check')
  @ApiOperation({
    summary: 'Check selected physical units for a rental period',
    description: 'Uses the current eligibility rules and existing unit blocks. This check does not create a booking.',
  })
  check(@CurrentUser() user: AccessTokenPayload, @Body() input: CheckAvailabilityDto) {
    return this.availability.check(user.sub, input);
  }

  @Get('cart')
  @ApiOperation({
    summary: 'Check the units currently selected in the cart',
    description: 'Each cart or package line is checked for its stored rental period. No booking block is created.',
  })
  checkCart(@CurrentUser() user: AccessTokenPayload) {
    return this.availability.checkCart(user.sub);
  }
}
