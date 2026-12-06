import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Ip } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthService } from '../services/auth.service';
import {
  PhoneRequest,
  LoginRequest,
  LogoutRequest,
  RefreshTokenRequest,
  RegisterRequest,
  ResendOtpRequest,
  ResetPasswordRequest,
  VerifyOtpRequest,
} from '../dto/auth.dto';
import { AddressInput, UpdateAddressRequest, UpdateProfileRequest } from '../dto/account.dto';
import { CurrentUser } from '../current-user.decorator';
import { Public } from '../auth.decorators';
import { AccessTokenPayload } from '../interfaces';

@ApiTags('Public / Auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  register(@Body() input: RegisterRequest, @Ip() source: string) {
    return this.auth.register(input, source);
  }

  @Public()
  @Post('verify-otp')
  verifyOtp(@Body() input: VerifyOtpRequest, @Ip() source: string) {
    return this.auth.verifyRegistrationOtp(input.phone, input.otp, source);
  }

  @Public()
  @Post('resend-otp')
  resendOtp(@Body() input: ResendOtpRequest, @Ip() source: string) {
    return this.auth.resendOtp(input.phone, input.purpose, source);
  }

  @Public()
  @Post('login')
  login(@Body() input: LoginRequest, @Ip() source: string) {
    return this.auth.login(input.phone, input.password, source);
  }

  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() input: PhoneRequest, @Ip() source: string) {
    return this.auth.forgotPassword(input.phone, source);
  }

  @Public()
  @Post('forgot-password/verify-otp')
  verifyPasswordResetOtp(@Body() input: VerifyOtpRequest, @Ip() source: string) {
    return this.auth.verifyPasswordResetOtp(input.phone, input.otp, source);
  }

  @Public()
  @Post('reset-password')
  resetPassword(@Body() input: ResetPasswordRequest, @Ip() source: string) {
    return this.auth.resetPassword(input.resetToken, input.password, input.passwordConfirmation, source);
  }

  @Public()
  @Post('refresh-token')
  refresh(@Body() input: RefreshTokenRequest) {
    return this.auth.refresh(input.refreshToken);
  }

  @Post('logout')
  @ApiBearerAuth()
  logout(@CurrentUser() user: AccessTokenPayload, @Body() input: LogoutRequest) {
    return this.auth.logout(user.sub, input.refreshToken);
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
  updateAddress(
    @CurrentUser() user: AccessTokenPayload,
    @Param('addressId', ParseUUIDPipe) addressId: string,
    @Body() input: UpdateAddressRequest,
  ) {
    return this.auth.updateAddress(user.sub, addressId, input);
  }

  @ApiBearerAuth()
  @Delete('addresses/:addressId')
  deleteAddress(@CurrentUser() user: AccessTokenPayload, @Param('addressId', ParseUUIDPipe) addressId: string) {
    return this.auth.deleteAddress(user.sub, addressId);
  }
}
