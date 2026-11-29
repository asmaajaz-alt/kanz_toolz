import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const valid = {
    NODE_ENV: 'test',
    PORT: '3000',
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: '5432',
    DATABASE_USER: 'kanz',
    DATABASE_PASSWORD: 'kanz_local_password',
    DATABASE_NAME: 'kanz_tools',
    REDIS_HOST: 'localhost',
    REDIS_PORT: '6379',
    JWT_ACCESS_SECRET: 'test-access-secret-that-is-at-least-32-chars',
    JWT_REFRESH_SECRET: 'test-refresh-secret-that-is-at-least-32-chars',
    GREEN_API_URL: 'https://api.green-api.com',
    GREEN_API_ID: 'test-instance-id',
    GREEN_API_TOKEN: 'test-instance-token',
    OTP_OUTBOX_ENCRYPTION_KEY: 'a'.repeat(64),
  };

  it('accepts a complete environment', () => {
    const config = validateEnv(valid);
    expect(config.DATABASE_NAME).toBe('kanz_tools');
    expect(config.OTP_EXPIRATION_SECONDS).toBe(300);
    expect(config.OTP_MAX_ATTEMPTS).toBe(5);
    expect(config.PASSWORD_RESET_EXPIRATION_SECONDS).toBe(300);
    expect(config.PASSWORD_RESET_MAX_ATTEMPTS).toBe(5);
  });

  it('rejects a missing database name', () => {
    const config = { ...valid, DATABASE_NAME: '' };
    expect(() => validateEnv(config)).toThrow(/Invalid environment configuration/);
  });

  it('requires GREEN-API credentials', () => {
    expect(() => validateEnv({
      ...valid,
      GREEN_API_TOKEN: '',
    })).toThrow(/Invalid environment configuration/);
  });

  it('requires an HTTPS GREEN-API base URL', () => {
    expect(() => validateEnv({
      ...valid,
      GREEN_API_URL: 'http://api.green-api.com',
    })).toThrow(/Invalid environment configuration/);
  });

  it('keeps OTP expiry and incorrect-attempt limits at five minutes and five attempts', () => {
    expect(() => validateEnv({
      ...valid,
      OTP_EXPIRATION_SECONDS: '600',
    })).toThrow(/Invalid environment configuration/);
    expect(() => validateEnv({
      ...valid,
      OTP_MAX_ATTEMPTS: '6',
    })).toThrow(/Invalid environment configuration/);
    expect(() => validateEnv({
      ...valid,
      PASSWORD_RESET_EXPIRATION_SECONDS: '600',
    })).toThrow(/Invalid environment configuration/);
    expect(() => validateEnv({
      ...valid,
      PASSWORD_RESET_MAX_ATTEMPTS: '6',
    })).toThrow(/Invalid environment configuration/);
  });
});
