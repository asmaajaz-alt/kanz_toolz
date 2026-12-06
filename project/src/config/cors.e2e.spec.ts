import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureCors } from './cors';

@Controller('resource')
class TestController {
  @Get()
  read() {
    return { ok: true };
  }
}

@Module({ controllers: [TestController] })
class TestModule {}

describe('CORS HTTP policy', () => {
  let app: INestApplication;
  const origin = 'https://frontend.example';

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = module.createNestApplication();
    configureCors(app, origin + ',http://localhost:5173', 600);
    await app.init();
  });

  afterAll(async () => app.close());

  it('allows each configured origin and removes CORS headers for unlisted origins', async () => {
    for (const allowed of [origin, 'http://localhost:5173']) {
      await request(app.getHttpServer()).get('/resource').set('Origin', allowed)
        .expect(200).expect('Access-Control-Allow-Origin', allowed);
    }
    const denied = await request(app.getHttpServer()).get('/resource').set('Origin', 'https://denied.example').expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('handles bearer preflight with bounded headers and caching', async () => {
    const response = await request(app.getHttpServer()).options('/resource')
      .set('Origin', origin).set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type,accept')
      .expect(204).expect('Access-Control-Allow-Origin', origin)
      .expect('Access-Control-Max-Age', '600');
    expect(response.headers['access-control-allow-methods']).toBe('GET,POST,PATCH,PUT,DELETE,OPTIONS');
    expect(response.headers['access-control-allow-headers']).toBe('Content-Type,Authorization,Accept,Idempotency-Key');
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    const denied = await request(app.getHttpServer()).options('/resource').set('Origin', 'https://denied.example')
      .set('Access-Control-Request-Method', 'PATCH');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});