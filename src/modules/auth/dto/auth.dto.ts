import { IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterRequest {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;

  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  password!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  passwordConfirmation!: string;
}

export class VerifyOtpRequest {
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @Matches(/^\d{6}$/)
  otp!: string;
}

export class ResendOtpRequest {
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @IsEnum(['REGISTER', 'PASSWORD_RESET'])
  purpose!: 'REGISTER' | 'PASSWORD_RESET';
}

export class LoginRequest {
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;

  @IsString()
  password!: string;
}

export class RefreshTokenRequest {
  @IsString()
  @MinLength(32)
  refreshToken!: string;
}

export class ForgotPasswordRequest {
  @Matches(/^\+[1-9]\d{7,14}$/)
  phone!: string;
}

export class ResetPasswordRequest {
  @IsString()
  @MinLength(32)
  resetToken!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  password!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(72)
  passwordConfirmation!: string;
}

export class LogoutRequest {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
