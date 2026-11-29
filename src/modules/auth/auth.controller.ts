import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import {
  ForgotPasswordRequest,
  LoginRequest,
  LogoutRequest,
  RefreshTokenRequest,
  RegisterRequest,
  ResendOtpRequest,
  ResetPasswordRequest,
  VerifyOtpRequest,
} from './dto/auth.dto';
import { AddressInput, UpdateOwnerDetailsRequest, UpdateProfileRequest } from './dto/account.dto';
import { CurrentUser } from './current-user.decorator';
import { Public } from './auth.decorators';
import { AccessTokenPayload } from './interfaces';
import { ResourceOwnershipGuard, ResourceParam } from './auth.guards';

@ApiTags('Public / Auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  register(@Body() input: RegisterRequest) {
    return this.auth.register(input);
  }

  @Public()
  @Post('verify-otp')
  verifyOtp(@Body() input: VerifyOtpRequest) {
    return this.auth.verifyRegistrationOtp(input.phone, input.otp);
  }

  @Public()
  @Post('resend-otp')
  @HttpCode(HttpStatus.ACCEPTED)
  resendOtp(@Body() input: ResendOtpRequest) {
    return this.auth.resendOtp(input.phone, input.purpose);
  }

  @Public()
  @Post('login')
  login(@Body() input: LoginRequest) {
    return this.auth.login(input.phone, input.password);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  forgotPassword(@Body() input: ForgotPasswordRequest) {
    return this.auth.forgotPassword(input.phone);
  }

  @Public()
  @Post('forgot-password/verify-otp')
  verifyPasswordResetOtp(@Body() input: VerifyOtpRequest) {
    return this.auth.verifyPasswordResetOtp(input.phone, input.otp);
  }

  @Public()
  @Post('reset-password')
  resetPassword(@Body() input: ResetPasswordRequest) {
    return this.auth.resetPassword(input.resetToken, input.password, input.passwordConfirmation);
  }

  @Public()
  @Post('refresh-token')
  refresh(@Body() input: RefreshTokenRequest) {
    return this.auth.refresh(input.refreshToken);
  }

  @Post('logout')
  @ApiBearerAuth()
  logout(@CurrentUser() user: AccessTokenPayload, @Body() input: LogoutRequest) {
    return this.auth.logout(user.sub, user, input.refreshToken);
  }
}

@ApiTags('Authenticated user')
@Controller({ path: 'account', version: '1' })
export class AccountController {
  constructor(private readonly auth: AuthService) {}

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AccessTokenPayload) {
    return this.auth.me(user.sub);
  }

  @ApiBearerAuth()
  @Patch('me')
  updateProfile(@CurrentUser() user: AccessTokenPayload, @Body() input: UpdateProfileRequest) {
    return this.auth.updateProfile(user.sub, input.fullName);
  }

  @ApiBearerAuth()
  @Get('owner-details')
  ownerDetails(@CurrentUser() user: AccessTokenPayload) {
    return this.auth.ownerDetails(user.sub);
  }

  @ApiBearerAuth()
  @Patch('owner-details')
  updateOwnerDetails(
    @CurrentUser() user: AccessTokenPayload,
    @Body() input: UpdateOwnerDetailsRequest,
  ) {
    return this.auth.updateOwnerDetails(user.sub, input);
  }

  @ApiBearerAuth()
  @Get('addresses')
  listAddresses(@CurrentUser() user: AccessTokenPayload) {
    return this.auth.listAddresses(user.sub);
  }

  @ApiBearerAuth()
  @Post('addresses')
  createAddress(@CurrentUser() user: AccessTokenPayload, @Body() input: AddressInput) {
    return this.auth.createAddress(user.sub, input);
  }

  @ApiBearerAuth()
  @Patch('addresses/:addressId')
  @ResourceParam('addressId')
  @UseGuards(ResourceOwnershipGuard)
  updateAddress(
    @CurrentUser() user: AccessTokenPayload,
    @Param('addressId') addressId: string,
    @Body() input: AddressInput,
  ) {
    return this.auth.updateAddress(user.sub, addressId, input);
  }

  @ApiBearerAuth()
  @Delete('addresses/:addressId')
  @ResourceParam('addressId')
  @UseGuards(ResourceOwnershipGuard)
  deleteAddress(@CurrentUser() user: AccessTokenPayload, @Param('addressId') addressId: string) {
    return this.auth.deleteAddress(user.sub, addressId);
  }
}
