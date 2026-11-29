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
import { UnifiedUserOwnership1800000000000 } from '../../database/migrations/1800000000000-unified-user-ownership';
import { CompanyOperationsAndSecurity1810000000000 } from '../../database/migrations/1810000000000-company-operations-and-security';
import { RedisModule } from '../../redis/redis.module';
import { AuthModule } from './auth.module';
import {
  JwtAuthGuard,
  PermissionsGuard,
  RolesGuard,
} from './auth.guards';
import { UsersModule } from '../users/users.module';
import { EmployeesModule } from '../employees/employees.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { WhatsAppOtpSender } from './whatsapp-otp.sender';
import { CategoriesModule } from '../categories/categories.module';
import { ProductsModule } from '../products/products.module';
import { UnitsModule } from '../units/units.module';
import { OrdersModule } from '../orders/orders.module';
import { AdminModule } from '../admin/admin.module';
import { PaymentsModule } from '../payments/payments.module';
import { FinanceModule } from '../finance/finance.module';

describe('Phase 2 database-backed authentication (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let testDatabase: string;
  const sentOtps = new Map<string, string>();
  const getOtp = async (phone: string, previous?: string): Promise<string> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const otp = sentOtps.get(phone);
      if (otp && otp !== previous) return otp;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`No OTP was sent for ${phone}`);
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
    process.env.OTP_OUTBOX_ENCRYPTION_KEY = 'a'.repeat(64);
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
        UnifiedUserOwnership1800000000000,
        CompanyOperationsAndSecurity1810000000000,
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
        EmployeesModule,
        DeliveryModule,
        CategoriesModule,
        ProductsModule,
        UnitsModule,
        OrdersModule,
        AdminModule,
        PaymentsModule,
        FinanceModule,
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
      .expect(202);
    const otp = await getOtp(phone);

    await request(app.getHttpServer())
      .post('/api/v1/auth/resend-otp')
      .send({ phone, purpose: 'REGISTER' })
      .expect(202)
      .expect(({ body }) => expect(body.data.resendCooldownSeconds).toBe(60));

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: '999999' })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_INVALID_OR_EXPIRED'));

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
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`)
      .send({ refreshToken: newRefresh })
      .expect(201)
      .expect(({ body }) => expect(body.data.loggedOut).toBe(true));

    await request(app.getHttpServer())
      .get('/api/v1/account/me')
      .set('Authorization', `Bearer ${refreshed.body.data.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/account/me')
      .set('Authorization', `Bearer ${verify.body.data.accessToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh-token')
      .send({ refreshToken: oldRefresh })
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('REFRESH_TOKEN_REUSE'));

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
      .expect(202);

    const registrationOtp = await getOtp(phone);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: registrationOtp })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone, password: oldPassword })
      .expect(201);
    const oldRefresh = login.body.data.refreshToken as string;
    const oldAccessToken = login.body.data.accessToken as string;

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ phone })
      .expect(202);
    const resetOtp = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone, otp: await getOtp(phone, registrationOtp) })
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
      .get('/api/v1/account/me')
      .set('Authorization', `Bearer ${oldAccessToken}`)
      .expect(401);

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
      .send({ phone, otp: await getOtp(phone) })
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
      .expect(202);

    await dataSource.query(
      'UPDATE otp_challenges SET expires_at = now() - interval \'1 second\' WHERE phone = $1',
      [expiredPhone],
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: expiredPhone, otp: await getOtp(expiredPhone) })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_INVALID_OR_EXPIRED'));

    const ownerPhone = `+9636${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Address Owner',
        phone: ownerPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: ownerPhone, otp: await getOtp(ownerPhone) })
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
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: otherPhone, otp: await getOtp(otherPhone) })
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
      .expect(202);

    await request(app.getHttpServer())
      .post('/api/v1/auth/resend-otp')
      .send({ phone, purpose: 'REGISTER' })
      .expect(202)
      .expect(({ body }) => expect(body.data.resendCooldownSeconds).toBe(60));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ phone, otp: '999999' });
      if (attempt < 4) expect(response.status).toBe(422);
      else {
        expect(response.status).toBe(422);
        expect(response.body.error.code).toBe('OTP_INVALID_OR_EXPIRED');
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
      .expect(202);
    const registrationOtp = await getOtp(resetPhone);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: resetPhone, otp: registrationOtp })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ phone: resetPhone })
      .expect(202);

    await dataSource.query(
      'UPDATE otp_challenges SET expires_at = now() - interval \'1 second\' WHERE phone = $1 AND purpose = $2',
      [resetPhone, 'PASSWORD_RESET'],
    );
    await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone: resetPhone, otp: await getOtp(resetPhone, registrationOtp) })
      .expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_INVALID_OR_EXPIRED'));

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

  it('supports Admin-approved owner catalog requests and owner-scoped listings', async () => {
    const password = 'OwnerFlow!12345';
    const ownerPhone = `+9632${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Equipment Owner',
        phone: ownerPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: ownerPhone, otp: await getOtp(ownerPhone) })
      .expect(201);
    const ownerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: ownerPhone, password })
      .expect(201);
    const ownerToken = ownerLogin.body.data.accessToken as string;
    const [ownerUser] = await dataSource.query(
      'SELECT id FROM users WHERE phone = $1',
      [ownerPhone],
    ) as Array<{ id: string }>;

    const adminPhone = `+9631${String(Date.now()).slice(-8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Catalog Admin',
        phone: adminPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: adminPhone, otp: await getOtp(adminPhone) })
      .expect(201);
    const [adminUser] = await dataSource.query(
      'SELECT id FROM users WHERE phone = $1',
      [adminPhone],
    ) as Array<{ id: string }>;
    await dataSource.query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, id FROM roles WHERE name = 'ADMIN'`,
      [adminUser.id],
    );
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: adminPhone, password })
      .expect(201);
    const adminToken = adminLogin.body.data.accessToken as string;

    const categoryRequest = await request(app.getHttpServer())
      .post('/api/v1/categories/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Owner Tools Category', description: 'Tools for rental' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/categories/requests/${categoryRequest.body.data.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);
    const categoryId = categoryRequest.body.data.approvedCategoryId ??
      (await dataSource.query(
        'SELECT approved_category_id AS id FROM category_requests WHERE id = $1',
        [categoryRequest.body.data.id],
      ) as Array<{ id: string }>)[0].id;

    const productRequest = await request(app.getHttpServer())
      .post('/api/v1/products/requests')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId,
        name: 'Portable Drill',
        description: 'Cordless tool',
        brand: 'Kanz',
        variantName: '18V',
        specifications: { voltage: '18V' },
      })
      .expect(201);
    const approvedProductRequest = await request(app.getHttpServer())
      .patch(`/api/v1/admin/products/requests/${productRequest.body.data.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);
    const variantId = approvedProductRequest.body.data.approvedVariantId as string;

    const unit = await request(app.getHttpServer())
      .post('/api/v1/units')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        variantId,
        title: 'Owner Drill Listing',
        description: 'Ready to rent',
        rentalPrice: 1250,
        conditionGrade: 'GOOD',
      })
      .expect(201);
    expect(unit.body.data.approvalStatus).toBe('PENDING_REVIEW');
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/units/${unit.body.data.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);

    const unavailable = await request(app.getHttpServer())
      .get('/api/v1/units?pageSize=1')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(unavailable.body.data.items).toHaveLength(0);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/units/${unit.body.data.id}/shipment/in-transit`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/units/${unit.body.data.id}/receive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const available = await request(app.getHttpServer())
      .get('/api/v1/units?pageSize=1')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(available.body.data.items).toHaveLength(1);
    expect(available.body.data.items[0].ownerUserId).toBeUndefined();

    const ownUnits = await request(app.getHttpServer())
      .get('/api/v1/units/mine')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(ownUnits.body.data.items[0].ownerUserId).toBe(ownerUser.id);

    await request(app.getHttpServer())
      .patch(`/api/v1/units/${unit.body.data.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ title: 'Owner edit after company acceptance' })
      .expect(409);

    await request(app.getHttpServer())
      .get('/api/v1/owner/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/api/v1/units/${unit.body.data.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Unauthorized owner edit' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/v1/account/owner-details')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ businessName: 'Owner Tools' })
      .expect(200);
    const details = await request(app.getHttpServer())
      .get('/api/v1/account/owner-details')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(details.body.data.businessName).toBe('Owner Tools');
    expect(details.body.data.bankAccountNumber).toBeUndefined();

    const earnings = await request(app.getHttpServer())
      .get('/api/v1/owner/earnings')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(earnings.body.data.payouts).toEqual([]);
  }, 120000);

  it('restricts admin management to Super Admin and soft-deletes employee accounts', async () => {
    const superAdminPhone = `+9639${String(Date.now()).slice(-8)}`;
    const password = 'LongBootstrapPass!123';
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Super Admin Seed',
        phone: superAdminPhone,
        password,
        passwordConfirmation: password,
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: superAdminPhone, otp: await getOtp(superAdminPhone) })
      .expect(201);
    const [superAdminUser] = await dataSource.query(
      'SELECT id FROM users WHERE phone = $1',
      [superAdminPhone],
    ) as Array<{ id: string }>;
    await dataSource.query('DELETE FROM user_roles WHERE user_id = $1', [superAdminUser.id]);
    await dataSource.query(
      `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, id FROM roles WHERE name = 'SUPER_ADMIN'`,
      [superAdminUser.id],
    );
    const superAdminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phone: superAdminPhone, password })
      .expect(201);
    const superAdminToken = superAdminLogin.body.data.accessToken as string;

    const adminPhone = `+9639${String(Date.now() + 1).slice(-8)}`;
    const admin = await request(app.getHttpServer())
      .post('/api/v1/super-admin/admins')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        fullName: 'Managed Admin',
        phone: adminPhone,
        initialPassword: password,
      })
      .expect(201);
    expect(admin.body.data.phoneVerified).toBe(false);
    const adminSession = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: adminPhone, otp: await getOtp(adminPhone) })
      .expect(201);
    const adminToken = adminSession.body.data.accessToken as string;
    await request(app.getHttpServer())
      .get('/api/v1/super-admin/admins')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    const employeePhone = `+9639${String(Date.now() + 2).slice(-8)}`;
    const employee = await request(app.getHttpServer())
      .post('/api/v1/admin/employees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fullName: 'Managed Employee',
        phone: employeePhone,
        initialPassword: password,
        employeeCode: `EMP-${Date.now()}`,
        jobTitle: 'Operations',
      })
      .expect(201);
    const employeeSession = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone: employeePhone, otp: await getOtp(employeePhone) })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/employees/${employee.body.data.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/account/me')
      .set('Authorization', `Bearer ${employeeSession.body.data.accessToken}`)
      .expect(401);
    const [deletedEmployee] = await dataSource.query(
      `SELECT employee.deleted_at AS "deletedAt", account.status
       FROM employees employee
       JOIN users account ON account.id = employee.user_id
       WHERE employee.id = $1`,
      [employee.body.data.id],
    ) as Array<{ deletedAt: Date | null; status: string }>;
    expect(deletedEmployee.deletedAt).not.toBeNull();
    expect(deletedEmployee.status).toBe('DELETED');

    await request(app.getHttpServer())
      .patch(`/api/v1/super-admin/admins/${admin.body.data.id}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/account/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(401);
  }, 120000);

  it('confirms an online-mock payment once and requires an idempotency key', async () => {
    const phone = `+9639${String(Date.now() + 3).slice(-8)}`;
    const password = 'LongPaymentPass!123';
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        fullName: 'Mock Payment Customer',
        phone,
        password,
        passwordConfirmation: password,
      })
      .expect(202);
    const session = await request(app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ phone, otp: await getOtp(phone) })
      .expect(201);
    const [paymentUser] = await dataSource.query(
      'SELECT id FROM users WHERE phone = $1',
      [phone],
    ) as Array<{ id: string }>;
    const userId = paymentUser.id;
    const accessToken = session.body.data.accessToken as string;
    const [zone] = await dataSource.query(
      `SELECT id, delivery_fee AS "deliveryFee"
       FROM delivery_zones WHERE name = 'Damascus' AND city = 'Damascus'`,
    ) as Array<{ id: string; deliveryFee: string }>;
    const addressResult = await dataSource.query(
      `INSERT INTO addresses (user_id, address_type, city, area, is_default)
       VALUES ($1, 'HOME', 'Test City', 'Test Area', true)
       RETURNING id`,
      [userId],
    ) as Array<{ id: string }>;
    await dataSource.query(
      `INSERT INTO delivery_zone_areas (delivery_zone_id, city, area)
       VALUES ($1, 'Test City', 'Test Area')`,
      [zone.id],
    );
    const orderId = await dataSource.transaction(async (manager) => {
      const orders = await manager.query(
        `INSERT INTO orders (
           order_number, user_id, status, rental_total, insurance_total,
           delivery_zone_id, delivery_fee, technician_requested, technician_fee,
           total_amount, currency
         )
         VALUES ($1, $2, 'PENDING', 100, 0, $3, $4, false, 0, $5, 'SYP')
         RETURNING id`,
        [
          `MOCK-${Date.now()}`,
          userId,
          zone.id,
          zone.deliveryFee,
          (100 + Number(zone.deliveryFee)).toFixed(2),
        ],
      ) as Array<{ id: string }>;
      await manager.query(
        `INSERT INTO order_lines (
           order_id, package_type, rental_start, rental_end,
           delivery_address_id
         )
         VALUES ($1, 'CUSTOM', now() + interval '1 day',
                 now() + interval '2 days', $2)`,
        [orders[0].id, addressResult[0].id],
      );
      return orders[0].id;
    });
    const paymentResult = await dataSource.query(
      `INSERT INTO payments (
         order_id, user_id, amount, currency, payment_method, status
       )
       SELECT $1, $2, total_amount, currency, 'ONLINE_MOCK', 'PENDING'
       FROM orders WHERE id = $1
       RETURNING id`,
      [orderId, userId],
    ) as Array<{ id: string }>;

    const payment = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentResult[0].id}/online-mock/confirm`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(400);
    expect(payment.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const first = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentResult[0].id}/online-mock/confirm`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Idempotency-Key', 'mock-payment-e2e-key')
      .expect(200);
    expect(first.body.data.status).toBe('PAID');
    expect(first.body.data.transactionReference).toMatch(/^MOCK-/);
    const repeated = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentResult[0].id}/online-mock/confirm`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Idempotency-Key', 'mock-payment-e2e-key')
      .expect(200);
    expect(repeated.body.data).toEqual(first.body.data);
    const [ledger] = await dataSource.query(
      `SELECT COUNT(*)::int AS count
       FROM ledger_entries
       WHERE payment_id = $1 AND entry_type = 'CHECKOUT_PAYMENT_COLLECTED'`,
      [paymentResult[0].id],
    ) as Array<{ count: number }>;
    expect(ledger.count).toBe(1);
  }, 120000);
});
