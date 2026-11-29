import {
  INestApplication,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from '../../config/env.validation';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Client } from 'pg';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from '../../common/interceptors/response-envelope.interceptor';
import { InitialSchema1735689600000 } from '../../database/migrations/1735689600000-initial-schema';
import { SchemaIntegrity1735776000000 } from '../../database/migrations/1735776000000-schema-integrity';
import { Phase2AuthIntegrity1790000000000 } from '../../database/migrations/1790000000000-phase2-auth-integrity';
import { RedisModule } from '../../redis/redis.module';
import { AuthModule } from './auth.module';
import {
  JwtAuthGuard,
  PermissionsGuard,
  RolesGuard,
} from './auth.guards';
import { UsersModule } from '../users/users.module';
import { ProvidersModule } from '../providers/providers.module';
import { EmployeesModule } from '../employees/employees.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { WhatsAppOtpSender } from './whatsapp-otp.sender';

describe('Phase 2 database-backed authentication (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let testDatabase: string;
  const sentOtps = new Map<string, string>();
  const getOtp = (phone: string): string => {
    const otp = sentOtps.get(phone);
    if (!otp) throw new Error(`No OTP was sent for ${phone}`);
    return otp;
  };

  const dbHost = process.env.DATABASE_HOST ?? 'localhost';
  const dbPort = Number(process.env.DATABASE_PORT ?? 5432);
  const dbUser = process.env.DATABASE_USER ?? 'postgres';
  const dbPassword = process.env.DATABASE_PASSWORD ?? '0000';
  const adminDatabase = 'postgres';

  beforeAll(async () => {
    testDatabase = `kanz_auth_e2e_${process.pid}_${Date.now()}`;
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_HOST = dbHost;
    process.env.DATABASE_PORT = String(dbPort);
    process.env.DATABASE_USER = dbUser;
    process.env.DATABASE_PASSWORD = dbPassword;
    process.env.DATABASE_NAME = testDatabase;
    process.env.REDIS_HOST = process.env.REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = process.env.REDIS_PORT ?? '6379';
    process.env.JWT_ACCESS_SECRET = 'e2e-access-secret-at-least-32-characters';
    process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret-at-least-32-characters';
    process.env.GREEN_API_URL = 'https://api.green-api.com';
    process.env.GREEN_API_ID = 'e2e-instance';
    process.env.GREEN_API_TOKEN = 'e2e-token';
    process.env.OTP_EXPIRATION_SECONDS = '300';
    process.env.OTP_RESEND_COOLDOWN_SECONDS = '60';
    process.env.OTP_MAX_ATTEMPTS = '5';
    process.env.PASSWORD_RESET_EXPIRATION_SECONDS = '300';
    process.env.PASSWORD_RESET_RESEND_COOLDOWN_SECONDS = '60';
    process.env.PASSWORD_RESET_MAX_ATTEMPTS = '5';
    process.env.ACCESS_TOKEN_EXPIRATION_SECONDS = '900';
    process.env.REFRESH_TOKEN_EXPIRATION_SECONDS = '604800';

    const admin = new Client({
      host: dbHost,
      port: dbPort,
      user: dbUser,
      password: dbPassword,
      database: adminDatabase,
    });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${testDatabase}`);
    await admin.end();

    dataSource = new DataSource({
      type: 'postgres',
      host: dbHost,
      port: dbPort,
      username: dbUser,
      password: dbPassword,
      database: testDatabase,
      migrations: [
        InitialSchema1735689600000,
        SchemaIntegrity1735776000000,
        Phase2AuthIntegrity1790000000000,
      ],
      synchronize: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
        TypeOrmModule.forRoot({
          type: 'postgres',
          host: dbHost,
          port: dbPort,
          username: dbUser,
          password: dbPassword,
          database: testDatabase,
          autoLoadEntities: true,
          synchronize: false,
        }),
        RedisModule,
        AuthModule,
        UsersModule,
        ProvidersModule,
        EmployeesModule,
        DeliveryModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    })
      .overrideProvider(WhatsAppOtpSender)
      .useValue({
        sendOtp: jest.fn(async (phone: string, otp: string): Promise<void> => {
          sentOtps.set(phone, otp);
        }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    await app.init();
  }, 120000);

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource?.isInitialized) await dataSource.destroy();

    const admin = new Client({
      host: dbHost,
      port: dbPort,
      user: dbUser,
      password: dbPassword,
      database: adminDatabase,
    });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${testDatabase} WITH (FORCE)`);
    await admin.end();
  }, 120000);

  it('completes registration, OTP, login, refresh, reuse, and logout journeys', async () => {
    const phone = `+9639${String(Date.now()).slice(-8)}`;
    const password = 'DatabasePass!123';

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Database E2E User',
        phone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);
    const otp = getOtp(phone);

    await request(app.getHttpServer())
      .post('/api/v1/auth/resend-otp')
      .send({ phone, purpose: 'REGISTER' })
      .expect(201)
      .expect(({ body }) => expect(body.data.resendAvailableIn).toBeGreaterThan(0));

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: '999999' })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_INVALID'));

    const verify = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp })
      .expect(201);
    expect(verify.body.data.accessToken).toEqual(expect.any(String));

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp })
      .expect(422);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password: 'WrongPass!123' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: '+963900000000', password })
      .expect(401);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password })
      .expect(201);
    const oldRefresh = login.body.data.refreshToken as string;

    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh-token')
      .send({ refreshToken: oldRefresh })
      .expect(201);
    const newRefresh = refreshed.body.data.refreshToken as string;
    expect(newRefresh).not.toBe(oldRefresh);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh-token')
      .send({ refreshToken: oldRefresh })
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('REFRESH_TOKEN_REUSE'));

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`)
      .send({ refreshToken: newRefresh })
      .expect(201)
      .expect(({ body }) => expect(body.data.loggedOut).toBe(true));

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh-token')
      .send({ refreshToken: newRefresh })
      .expect(401);
  }, 120000);

  it('completes the password-reset journey and revokes refresh sessions', async () => {
    const phone = `+9638${String(Date.now()).slice(-8)}`;
    const oldPassword = 'OldDatabase!123';
    const newPassword = 'NewDatabase!123';

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Reset E2E User',
        phone,
        password: oldPassword,
        passwordConfirmation: oldPassword,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: getOtp(phone) })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password: oldPassword })
      .expect(201);
    const oldRefresh = login.body.data.refreshToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ phone })
      .expect(201);
    const resetOtp = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone, otp: getOtp(phone) })
      .expect(201);
    const resetToken = resetOtp.body.data.resetToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({
        resetToken,
        password: newPassword,
        passwordConfirmation: newPassword,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password: oldPassword })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password: newPassword })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh-token')
      .send({ refreshToken: oldRefresh })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone, otp: getOtp(phone) })
      .expect(422);
  }, 120000);

  it('rejects expired OTP and protects another user address', async () => {
    const expiredPhone = `+9637${String(Date.now()).slice(-8)}`;
    const password = 'ExpiredPass!123';
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Expired OTP User',
        phone: expiredPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);

    await dataSource.query(
      'UPDATE otp_challenges SET expires_at = now() - interval \'1 second\' WHERE phone = $1',
      [expiredPhone],
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: expiredPhone, otp: getOtp(expiredPhone) })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_EXPIRED'));

    const ownerPhone = `+9636${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Address Owner',
        phone: ownerPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: ownerPhone, otp: getOtp(ownerPhone) })
      .expect(201);
    const ownerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: ownerPhone, password })
      .expect(201);
    const address = await request(app.getHttpServer())
      .post('/api/v1/account/addresses')
      .set('Authorization', `Bearer ${ownerLogin.body.data.accessToken}`)
      .send({ city: 'Damascus', area: 'Test Area', isDefault: true })
      .expect(201);

    const otherPhone = `+9635${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Other Address User',
        phone: otherPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: otherPhone, otp: getOtp(otherPhone) })
      .expect(201);
    const otherLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: otherPhone, password })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/v1/account/addresses/${address.body.data.id}`)
      .set('Authorization', `Bearer ${otherLogin.body.data.accessToken}`)
      .send({ city: 'Unauthorized Change', area: 'Test Area' })
      .expect(403);
  }, 120000);

  it('enforces resend cooldown, OTP attempt limits, password-reset expiry, and login throttling', async () => {
    const phone = `+9634${String(Date.now()).slice(-8)}`;
    const password = 'HardeningPass!123';

    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Attempt Limit User',
        phone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/resend-otp')
      .send({ phone, purpose: 'REGISTER' })
      .expect(201)
      .expect(({ body }) => expect(body.data.resendAvailableIn).toBeGreaterThan(0));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ phone, otp: '999999' });
      if (attempt < 4) expect(response.status).toBe(422);
      else {
        expect(response.status).toBe(422);
        expect(response.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
      }
    }

    const resetPhone = `+9633${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Expired Reset OTP User',
        phone: resetPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: resetPhone, otp: getOtp(resetPhone) })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ phone: resetPhone })
      .expect(201);

    await dataSource.query(
      'UPDATE otp_challenges SET expires_at = now() - interval \'1 second\' WHERE phone = $1 AND purpose = $2',
      [resetPhone, 'PASSWORD_RESET'],
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone: resetPhone, otp: getOtp(resetPhone) })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_EXPIRED'));

    for (let attempt = 0; attempt < 21; attempt += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phone: '+963200000000', password: 'WrongPassword!123' });
    }
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: '+963200000000', password: 'WrongPassword!123' })
      .expect(429);
  }, 120000);
});
