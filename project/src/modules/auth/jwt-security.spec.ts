import { JwtService } from '@nestjs/jwt';
import { JwtStrategy } from './auth.strategy';

describe('JWT access-token security', () => {
  const config = {
    getOrThrow: jest.fn().mockReturnValue('test-access-secret-that-is-at-least-32-characters'),
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-28T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('accepts a valid access token', async () => {
    const jwt = new JwtService();
    const token = jwt.sign(
      { sub: 'user-1', roles: ['CLIENT'], permissions: [] },
      { secret: config.getOrThrow(), expiresIn: 900 },
    );
    await expect(jwt.verifyAsync(token, { secret: config.getOrThrow() })).resolves
      .toMatchObject({ sub: 'user-1' });
  });

  it('rejects an expired access token', async () => {
    const jwt = new JwtService();
    const token = jwt.sign(
      { sub: 'user-1', roles: ['CLIENT'], permissions: [] },
      { secret: config.getOrThrow(), expiresIn: -1 },
    );
    await expect(jwt.verifyAsync(token, { secret: config.getOrThrow() })).rejects.toThrow();
  });

  it('rejects a token immediately after controlled 900-second expiration', async () => {
    const jwt = new JwtService();
    const token = jwt.sign(
      { sub: 'user-1', roles: ['CLIENT'], permissions: [] },
      { secret: config.getOrThrow(), expiresIn: 900 },
    );
    await expect(jwt.verifyAsync(token, { secret: config.getOrThrow() })).resolves.toBeDefined();
    jest.advanceTimersByTime(901 * 1000);
    await expect(jwt.verifyAsync(token, { secret: config.getOrThrow() })).rejects.toThrow();
  });

  it('rejects invalid token structure', async () => {
    const jwt = new JwtService();
    await expect(jwt.verifyAsync('not-a-jwt', { secret: config.getOrThrow() })).rejects.toThrow();
  });

  it('rejects an invalid JWT signature', async () => {
    const jwt = new JwtService();
    const token = jwt.sign(
      { sub: 'user-1', roles: ['ADMIN'], permissions: [] },
      { secret: 'one-signing-secret-that-is-at-least-32-chars', expiresIn: 900 },
    );
    await expect(jwt.verifyAsync(token, { secret: 'different-secret-that-is-at-least-32-chars' })).rejects.toThrow();
  });

  it('strategy rejects malformed claims before querying PostgreSQL', async () => {
    const users = { query: jest.fn() };
    const strategy = new JwtStrategy(config as never, users as never);
    await expect(strategy.validate({ sub: '' })).rejects.toThrow('INVALID_ACCESS_TOKEN');
    expect(users.query).not.toHaveBeenCalled();
  });
});
