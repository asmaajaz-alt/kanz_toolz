import { HttpException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import Redis from 'ioredis';

export const ratePolicies = {
  AUTH_RATE_LOGIN: '10,100,900',
  AUTH_RATE_OTP_ISSUE: '5,100,3600',
  AUTH_RATE_OTP_VERIFY: '20,200,900',
  AUTH_RATE_PASSWORD_RESET: '1,60,900',
};

export type RatePolicy = keyof typeof ratePolicies;

export function parseRatePolicy(value: string): [number, number, number] {
  if (!/^\d{1,6},\d{1,6},\d{1,6}$/.test(value)) throw new Error('Invalid rate policy');
  const [phone, source, window] = value.split(',').map(Number);
  if (!phone || !source || !window || window > 86_400) throw new Error('Invalid rate policy');
  return [phone, source, window];
}

const increment = `
  local count = redis.call('INCR', KEYS[1])
  if redis.call('PTTL', KEYS[1]) < 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return count
`;

export async function enforceRateLimit(redis: Redis, key: string, limit: number, window: number): Promise<void> {
  let count: unknown;
  try {
    count = await redis.eval(increment, 1, key, window);
    if (typeof count !== 'number') throw new Error('Invalid Redis response');
  } catch {
    throw new ServiceUnavailableException({
      code: 'AUTH_RATE_LIMIT_UNAVAILABLE', message: 'Authentication is temporarily unavailable',
    });
  }
  if (count > limit) {
    throw new HttpException({ code: 'RATE_LIMITED', message: 'Too many requests' }, HttpStatus.TOO_MANY_REQUESTS);
  }
}