import { HttpException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { enforceRateLimit } from './auth-rate-limit';

describe('Authentication rate limiting with Redis', () => {
  let redis: Redis;
  const key = 'kanz-test-rate:' + randomUUID();

  beforeAll(async () => {
    redis = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      lazyConnect: true, enableOfflineQueue: false, commandTimeout: 2000,
    });
    await redis.connect();
  });

  afterAll(async () => {
    if (redis?.status === 'ready') await redis.del(key);
    redis?.disconnect();
  });

  it('counts parallel requests and preserves and repairs expiry atomically', async () => {
    await redis.set(key, 0);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => enforceRateLimit(redis, key, 5, 2)));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(5);
    for (const result of results) {
      if (result.status === 'rejected') expect((result.reason as HttpException).getStatus()).toBe(429);
    }
    expect(await redis.get(key)).toBe('12');
    const initialTtl = await redis.pttl(key);
    expect(initialTtl).toBeGreaterThan(0);
    expect(initialTtl).toBeLessThanOrEqual(2000);
    await enforceRateLimit(redis, key, 15, 10);
    expect(await redis.pttl(key)).toBeLessThanOrEqual(initialTtl);
    await new Promise((resolve) => setTimeout(resolve, initialTtl + 50));
    expect(await redis.get(key)).toBeNull();
    await enforceRateLimit(redis, key, 5, 2);
    expect(await redis.get(key)).toBe('1');
  });

  it('fails closed when the Redis connection is down and recovers after reconnecting', async () => {
    const ended = new Promise<void>((resolve) => redis.once('end', resolve));
    redis.disconnect();
    await ended;
    await expect(enforceRateLimit(redis, key, 5, 2)).rejects.toMatchObject({
      status: 503, response: { code: 'AUTH_RATE_LIMIT_UNAVAILABLE' },
    });
    await redis.connect();
    await expect(enforceRateLimit(redis, key, 5, 2)).resolves.toBeUndefined();
  });
});