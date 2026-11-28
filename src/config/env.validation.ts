import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  @MinLength(1)
  DATABASE_HOST!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  DATABASE_PORT!: number;

  @IsString()
  @MinLength(1)
  DATABASE_USER!: string;

  @IsString()
  @MinLength(1)
  DATABASE_PASSWORD!: string;

  @IsString()
  @MinLength(1)
  DATABASE_NAME!: string;

  @IsString()
  @MinLength(1)
  REDIS_HOST!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT!: number;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET!: string;

  @IsEnum(['mock', 'provider'])
  OTP_DELIVERY_MODE: 'mock' | 'provider' = 'provider';

  @IsInt()
  @Min(60)
  OTP_EXPIRATION_SECONDS: number = 300;

  @IsInt()
  @Min(1)
  OTP_RESEND_COOLDOWN_SECONDS: number = 60;

  @IsInt()
  @Min(1)
  OTP_MAX_ATTEMPTS: number = 5;

  @IsInt()
  @Min(60)
  PASSWORD_RESET_EXPIRATION_SECONDS: number = 300;

  @IsInt()
  @Min(1)
  PASSWORD_RESET_MAX_ATTEMPTS: number = 5;

  @IsInt()
  @Min(1)
  PASSWORD_RESET_RESEND_COOLDOWN_SECONDS: number = 60;

  @IsInt()
  @Min(60)
  ACCESS_TOKEN_EXPIRATION_SECONDS: number = 900;

  @IsInt()
  @Min(60)
  REFRESH_TOKEN_EXPIRATION_SECONDS: number = 604800;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, {
    skipMissingProperties: false,
    whitelist: true,
    forbidNonWhitelisted: false,
  });

  if (errors.length > 0) {
    const messages = errors
      .flatMap((error) => Object.values(error.constraints ?? {}))
      .join('; ');
    throw new Error(`Invalid environment configuration: ${messages}`);
  }
  if (
    validated.NODE_ENV === NodeEnv.Production &&
    validated.OTP_DELIVERY_MODE === 'mock'
  ) {
    throw new Error(
      'Invalid environment configuration: OTP_DELIVERY_MODE=mock is prohibited in production',
    );
  }

  return validated;
}
