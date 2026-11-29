import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import {
  Equals,
  IsEnum,
  IsInt,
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

  return validated;
}
