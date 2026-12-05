import { validateEnv } from './env.validation';

describe('validateEnv', () => {
  const valid = {
    NODE_ENV: 'test',
    OTP_HMAC_SECRET: 'ab'.repeat(32),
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
    expect(config.FIREBASE_OAUTH_TIMEOUT_MS).toBe(5000);
    expect(config.FIREBASE_FCM_TIMEOUT_MS).toBe(5000);
  });

  it.each(['FIREBASE_OAUTH_TIMEOUT_MS', 'FIREBASE_FCM_TIMEOUT_MS'] as const)('validates %s', (key) => {
    expect(validateEnv({ ...valid, [key]: '750' })[key]).toBe(750);
    for (const value of ['0', '-1', '1.5', '30001', 'invalid']) {
      expect(() => validateEnv({ ...valid, [key]: value })).toThrow(key);
    }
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

  it('validates origin allowlists, rate policies and OTP keys at startup', () => {
    expect(validateEnv({
      ...valid, NODE_ENV: 'staging', CORS_ORIGINS: 'https://one.example,https://two.example',
    }).CORS_ORIGINS).toContain('https://two.example');
    for (const origin of ['*', 'https://one.example/path', 'https://', 'https://*.example', 'null']) {
      expect(() => validateEnv({ ...valid, NODE_ENV: 'production', CORS_ORIGINS: origin })).toThrow(/CORS_ORIGINS/);
    }
    expect(() => validateEnv({ ...valid, AUTH_RATE_LOGIN: '1,0,60' })).toThrow(/AUTH_RATE_LOGIN/);
    expect(() => validateEnv({ ...valid, OTP_HMAC_SECRET: 'not-hex' })).toThrow(/OTP_HMAC_SECRET/);
  });

  it.each(['0', '600', '86400'])('converts CORS max age %s from an environment string', (value) => {
    expect(validateEnv({ ...valid, CORS_MAX_AGE_SECONDS: value }).CORS_MAX_AGE_SECONDS).toBe(Number(value));
  });

  it.each(['', ' ', '1.5', '0x10', '-1', '86401'])('rejects invalid CORS max age %j', (value) => {
    expect(() => validateEnv({ ...valid, CORS_MAX_AGE_SECONDS: value })).toThrow(/CORS_MAX_AGE_SECONDS/);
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
