import { Transform } from 'class-transformer';
import { IsByteLength, IsIn, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

export class PhoneRequest {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;
}

export class RegisterRequest extends PhoneRequest {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;

  @IsString()
  @MinLength(12)
  @IsByteLength(1, 72)
  password!: string;

  @IsString()
  @MinLength(12)
  @IsByteLength(1, 72)
  passwordConfirmation!: string;
}

export class VerifyOtpRequest extends PhoneRequest {
  @Matches(/^\d{6}$/)
  otp!: string;
}

export class ResendOtpRequest extends PhoneRequest {
  @IsIn(['REGISTER', 'PASSWORD_RESET'])
  purpose!: 'REGISTER' | 'PASSWORD_RESET';
}

export class LoginRequest extends PhoneRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password!: string;
}

const opaqueCredential = /^[A-Za-z0-9_-]{64}$/;

export class RefreshTokenRequest {
  @Matches(opaqueCredential)
  refreshToken!: string;
}

export class ResetPasswordRequest {
  @Matches(opaqueCredential)
  resetToken!: string;

  @IsString()
  @MinLength(12)
  @IsByteLength(1, 72)
  password!: string;

  @IsString()
  @MinLength(12)
  @IsByteLength(1, 72)
  passwordConfirmation!: string;
}

export class LogoutRequest {
  @ValidateIf((_object, value) => value !== undefined)
  @Matches(opaqueCredential)
  refreshToken?: string;
}