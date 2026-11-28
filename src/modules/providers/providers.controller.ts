import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/current-user.decorator';
import { Permissions, Roles } from '../auth/auth.decorators';
import { AccessTokenPayload } from '../auth/interfaces';

class ActivateProviderRequest {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  businessName!: string;
}

@ApiTags('Provider')
@Controller({ path: 'providers', version: '1' })
export class ProvidersController {
  constructor(private readonly auth: AuthService) {}

  @Post('profile')
  @ApiBearerAuth()
  @Roles('CLIENT')
  @Permissions('provider.activate')
  activate(@CurrentUser() user: AccessTokenPayload, @Body() input: ActivateProviderRequest) {
    return this.auth.activateProvider(user.sub, input.businessName);
  }
}
