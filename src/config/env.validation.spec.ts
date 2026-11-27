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
  };

  it('accepts a complete environment', () => {
    expect(validateEnv(valid).DATABASE_NAME).toBe('kanz_tools');
  });

  it('rejects a missing database name', () => {
    const config = { ...valid, DATABASE_NAME: '' };
    expect(() => validateEnv(config)).toThrow(/Invalid environment configuration/);
  });
});
