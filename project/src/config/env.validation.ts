import 'reflect-metadata';
import { parseCorsOrigins } from './cors';
import { parseRatePolicy, ratePolicies, RatePolicy } from '../modules/auth/auth-rate-limit';
import { plainToInstance, Transform } from 'class-transformer';
import {
  Equals,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnv {
  Development = 'development',
  Production = 'production',
  Staging = 'staging',
  Test = 'test',
}

export class EnvironmentVariables {

  @IsString()
  @Matches(/^[0-9a-f]{64}$/i)
  OTP_HMAC_SECRET!: string;

  @IsString()
  CORS_ORIGINS = '';

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value)
  @IsInt()
  @Min(0)
  @Max(86400)
  CORS_MAX_AGE_SECONDS = 600;

  @IsString()
  AUTH_RATE_LOGIN = ratePolicies.AUTH_RATE_LOGIN;

  @IsString()
  AUTH_RATE_OTP_ISSUE = ratePolicies.AUTH_RATE_OTP_ISSUE;

  @IsString()
  AUTH_RATE_OTP_VERIFY = ratePolicies.AUTH_RATE_OTP_VERIFY;

  @IsString()
  AUTH_RATE_PASSWORD_RESET = ratePolicies.AUTH_RATE_PASSWORD_RESET;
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

  @IsUrl({ require_protocol: true, protocols: ['https'] })
  GREEN_API_URL!: string;

  @IsString()
  @MinLength(1)
  GREEN_API_ID!: string;

  @IsString()
  @MinLength(1)
  GREEN_API_TOKEN!: string;

  @IsString()
  @Matches(/^[0-9a-fA-F]{64}$/)
  OTP_OUTBOX_ENCRYPTION_KEY!: string;

  @IsInt()
  @Equals(300)
  OTP_EXPIRATION_SECONDS: number = 300;

  @IsInt()
  @Min(1)
  OTP_RESEND_COOLDOWN_SECONDS: number = 60;

  @IsInt()
  @Equals(5)
  OTP_MAX_ATTEMPTS: number = 5;

  @IsInt()
  @Equals(300)
  PASSWORD_RESET_EXPIRATION_SECONDS: number = 300;

  @IsInt()
  @Equals(5)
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

  @IsString()
  @MinLength(1)
  MEDIA_UPLOAD_DIR = 'storage/uploads';

  @IsInt()
  @Min(1)
  @Max(20 * 1024 * 1024)
  MEDIA_MAX_BYTES = 10 * 1024 * 1024;

  @IsInt()
  @Min(1)
  @Max(10000)
  MEDIA_MAX_WIDTH = 1600;

  @IsInt()
  @Min(1)
  @Max(10000)
  MEDIA_MAX_HEIGHT = 1600;

  @IsInt()
  @Min(1)
  @Max(100)
  MEDIA_WEBP_QUALITY = 82;

  @IsInt()
  @Min(1)
  @Max(20000)
  MEDIA_MAX_INPUT_DIMENSION = 8000;

  @IsOptional()
  @IsString()
  FIREBASE_PROJECT_ID?: string;

  @IsOptional()
  @IsString()
  FIREBASE_CLIENT_EMAIL?: string;

  @IsOptional()
  @IsString()
  FIREBASE_PRIVATE_KEY?: string;

  @IsInt()
  @Min(1)
  @Max(30000)
  FIREBASE_OAUTH_TIMEOUT_MS: number = 5000;

  @IsInt()
  @Min(1)
  @Max(30000)
  FIREBASE_FCM_TIMEOUT_MS: number = 5000;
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
  const greenApiUrl = new URL(validated.GREEN_API_URL);
  if (
    greenApiUrl.protocol !== 'https:' ||
    greenApiUrl.pathname !== '/' ||
    greenApiUrl.search.length > 0 ||
    greenApiUrl.hash.length > 0 ||
    greenApiUrl.username.length > 0 ||
    greenApiUrl.password.length > 0
  ) {
    throw new Error(
      'Invalid environment configuration: GREEN_API_URL must be an HTTPS API base URL without credentials, path, query, or fragment',
    );
  }

  if (
    validated.MEDIA_MAX_INPUT_DIMENSION < validated.MEDIA_MAX_WIDTH ||
    validated.MEDIA_MAX_INPUT_DIMENSION < validated.MEDIA_MAX_HEIGHT
  ) {
    throw new Error(
      'Invalid environment configuration: MEDIA_MAX_INPUT_DIMENSION must be at least the output width and height',
    );
  }
  parseCorsOrigins(validated.CORS_ORIGINS);
  for (const key of Object.keys(ratePolicies) as RatePolicy[]) {
    try {
      parseRatePolicy(validated[key]);
    } catch {
      throw new Error(`Invalid environment configuration: ${key} must be phoneLimit,sourceLimit,windowSeconds`);
    }
  }
  return validated;
}
