import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from './controllers/auth.controller';
import { AuthService } from './services/auth.service';

describe('Auth HTTP endpoints (e2e)', () => {
  let app: INestApplication;
  const authService = {
    register: jest.fn().mockResolvedValue({ resendCooldownSeconds: 60 }),
    login: jest.fn().mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresIn: 900,
      refreshExpiresIn: 604800,
    }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning();
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    await app.init();
  });

  afterAll(async () => app.close());

  it('accepts a valid registration DTO', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        phone: '+963912345678',
        password: 'LongPassword!123',
        passwordConfirmation: 'LongPassword!123',
      })
      .expect(201)
      .expect(({ body }) => expect(body.resendCooldownSeconds).toBe(60));
  });

  it('rejects unknown registration fields', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Test User',
        phone: '+963912345678',
        password: 'LongPassword!123',
        passwordConfirmation: 'LongPassword!123',
        role: 'ADMIN',
      })
      .expect(400);
  });

  it('returns a session for valid login DTO', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        phone: '+963912345678',
        password: 'LongPassword!123',
      })
      .expect(201)
      .expect(({ body }) => {
        expect(body.accessToken).toBe('access');
        expect(body.refreshToken).toBe('refresh');
      });
  });
});
