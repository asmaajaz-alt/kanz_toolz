import { ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import Redis from 'ioredis';
import { HealthService } from './health.service';

describe('HealthService', () => {
  function service(postgresOk: boolean, redisOk: boolean): HealthService {
    const dataSource = {
      query: jest.fn().mockImplementation(() => {
        if (!postgresOk) {
          return Promise.reject(new Error('db down'));
        }
        return Promise.resolve([{ '?column?': 1 }]);
      }),
    } as unknown as DataSource;

    const redis = {
      status: 'ready',
      ping: jest.fn().mockImplementation(() => {
        if (!redisOk) {
          return Promise.reject(new Error('redis down'));
        }
        return Promise.resolve('PONG');
      }),
      connect: jest.fn(),
    } as unknown as Redis;

    return new HealthService(dataSource, redis);
  }

  it('reports both dependencies up', async () => {
    await expect(service(true, true).check()).resolves.toEqual({
      status: 'ok',
      postgres: 'up',
      redis: 'up',
    });
  });

  it('fails when a dependency is down', async () => {
    await expect(service(true, false).check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
