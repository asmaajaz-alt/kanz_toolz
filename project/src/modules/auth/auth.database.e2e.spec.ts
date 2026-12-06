import {
  Controller,
  Get,
  INestApplication,
  UseGuards,
  ServiceUnavailableException,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiExcludeController, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { createWorkingSwagger } from '../../config/working-openapi';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createHash, randomBytes, randomInt } from 'crypto';
import { readFileSync } from 'fs';
import { Client } from 'pg';
import Redis from 'ioredis';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../../database/data-source';
import { TechnicianVisits1920000000000 } from '../../database/migrations/1920000000000-technician-visits';
import { FailedTechnicianVisits1930000000000 } from '../../database/migrations/1930000000000-failed-technician-visits';
import { OtpOutboxService } from './services/otp-outbox.service';
import { parse } from 'yaml';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from '../../common/interceptors/response-envelope.interceptor';
import { developmentAccounts, seedDevelopmentAccounts } from '../../database/seeds/development-accounts';
import { REDIS_CLIENT } from '../../redis/redis.constants';
import { otpDigest } from './otp-digest';
import { ratePolicies } from './auth-rate-limit';
import { Permissions, Roles } from './auth.decorators';
import { AssignedTaskGuard } from './auth.guards';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { OrderTaskEntity } from '../delivery/entities/delivery.entities';
import { WhatsAppOtpSender } from './services/whatsapp-otp.sender';
import { FcmPushSender } from '../notifications/services/fcm-push.sender';

@ApiExcludeController()
@Controller({ path: 'test/employee-tasks', version: '1' })
class EmployeeTaskFixtureController {
  @Get(':taskId')
  @Roles('EMPLOYEE')
  @Permissions('employee.task.read')
  @UseGuards(AssignedTaskGuard)
  read() {
    return { allowed: true };
  }
}

const phaseApiOperations = [
  'get /orders',
  'get /orders/{orderId}',
  'get /owner/earnings',
  'post /payments/{paymentId}/online-mock/confirm',
  'get /delivery/tasks',
  'get /delivery/tasks/{taskId}',
  'get /admin/delivery/tasks',
  'get /admin/delivery/tasks/{taskId}',
  'get /admin/delivery-zones',
  'post /admin/delivery-zones/{zoneId}/areas',
  'delete /admin/delivery-zones/areas/{areaId}',
  'patch /admin/orders/{orderId}/delivery-assignment',
  'patch /delivery/orders/{orderId}/dispatch',
  'patch /delivery/orders/{orderId}/handover',
  'patch /admin/orders/{orderId}/return-assignment',
  'patch /delivery/tasks/{taskId}/return-pickup',
  'patch /delivery/tasks/{taskId}/company-arrival',
  'post /orders/{orderId}/items/{orderItemId}/condition-inspections',
  'get /orders/{orderId}/condition-inspections',
  'get /condition-inspections/{inspectionId}',
  'post /orders/{orderId}/items/{orderItemId}/insurance/settle',
    ] as const;

describe('Database-backed authentication (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let testDatabase: string;
  const sentOtps = new Map<string, string>();
  const deliveryCounts = new Map<string, number>();
  const deliveryFailures = new Set<string>();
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
    testDatabase = `kanz_auth_e2e_${process.pid}_${Date.now()}_test`;
    process.env.NODE_ENV = 'test';
    process.env.OTP_HMAC_SECRET = 'ab'.repeat(32);
    process.env.OTP_OUTBOX_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    Object.assign(process.env, ratePolicies);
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
      migrations: AppDataSource.options.migrations,
      synchronize: false,
    });
    await dataSource.initialize();
    await dataSource.runMigrations();

    const { AppModule } = await import('../../app.module');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, TypeOrmModule.forFeature([EmployeeEntity, OrderTaskEntity])],
      controllers: [EmployeeTaskFixtureController],
    })
      .overrideProvider(REDIS_CLIENT)
      .useFactory({ factory: () => new Redis({
        host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT),
        keyPrefix: `${testDatabase}:`, lazyConnect: true, commandTimeout: 2500, maxRetriesPerRequest: 1,
      }) })
      .overrideProvider(WhatsAppOtpSender)
      .useValue({
        sendOtp: jest.fn(async (phone: string, otp: string): Promise<void> => {
          if (deliveryFailures.has(phone)) throw new ServiceUnavailableException('Test delivery failure');
          deliveryCounts.set(phone, (deliveryCounts.get(phone) ?? 0) + 1);
          sentOtps.set(phone, otp);
        }),
      })
      .overrideProvider(FcmPushSender)
      .useValue({ send: jest.fn().mockResolvedValue('disabled') })
      .compile();

    app = moduleRef.createNestApplication();
    app.use((req: object, _res: object, next: () => void) => {
      Object.defineProperty(req, 'ip', { value: testDatabase });
      next();
    });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    SwaggerModule.setup('docs', app, createWorkingSwagger(app));
    await app.init();
  }, 120000);

  afterAll(async () => {
    if (app) {
      const redis = app.get<Redis>(REDIS_CLIENT);
      if (redis.status === 'ready') {
        const prefix = `${testDatabase}:`;
        let cursor = '0';
        do {
          const [next, keys] = await redis.scan(cursor, 'MATCH', prefix + '*');
          if (keys.length) await redis.del(...keys.map((key) => key.slice(prefix.length)));
          cursor = next;
        } while (cursor !== '0');
      }
      await app.close();
    }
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

  it('maps every runtime entity column to the migrated database', async () => {
    const runtime = app.get(DataSource);
    expect(runtime.migrations.map(({ name }) => name)).toEqual(dataSource.migrations.map(({ name }) => name));
    const columns = await dataSource.query<Array<{ table_name: string; column_name: string }>>(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
    );
    const actual = new Set(columns.map(({ table_name, column_name }) => table_name + '.' + column_name));
    const mapped = runtime.entityMetadatas.flatMap((entity) => entity.columns.map(
      (column) => entity.tableName + '.' + column.databaseName,
    ));
    expect(mapped.filter((column) => !actual.has(column))).toEqual([]);
  });

  it('delivers an encrypted OTP event through the migrated outbox', async () => {
    const phone = '+12025550991';
    const otp = String(randomInt(100000, 1000000));
    const [{ id }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO users (full_name, phone, password_hash)
       VALUES ('Outbox fixture', $1, 'fixture') RETURNING id`,
      [phone],
    );
    const manager = app.get(DataSource).manager;
    await app.get(OtpOutboxService).enqueue(manager, id, otp, 'REGISTRATION');
    const [{ encrypted }] = await dataSource.query<Array<{ encrypted: boolean }>>(
      `SELECT payload ? 'ciphertext' AND NOT payload ? 'otp' AND NOT payload ? 'code' AS encrypted
       FROM outbox_events WHERE aggregate_id = $1`,
      [id],
    );
    expect(encrypted).toBe(true);

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const [{ published }] = await dataSource.query<Array<{ published: boolean }>>(
        'SELECT published_at IS NOT NULL AS published FROM outbox_events WHERE aggregate_id = $1',
        [id],
      );
      if (published) {
        expect(sentOtps.get(phone) === otp).toBe(true);
        expect(deliveryCounts.get(phone)).toBe(1);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Outbox fixture was not published');
  }, 6000);

  const digest = (secret: string) => createHash('sha256').update(secret).digest('hex');
  const phonePrefix = `+9639${randomInt(100_000_000, 1_000_000_000)}`;
  const password = 'CredentialTest!123';
  const newPassword = 'UpdatedCredential!123';
  const register = (phone: string) => request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send({ phone, fullName: 'Credential Test', password, passwordConfirmation: password })
    .expect(201);
  const verifyRegistration = (phone: string) => request(app.getHttpServer())
    .post('/api/v1/auth/verify-otp')
    .send({ phone, otp: getOtp(phone) });
  const login = (phone: string, candidate = password) => request(app.getHttpServer())
    .post('/api/v1/auth/login').send({ phone, password: candidate });
  const rotate = (refreshToken: string) => request(app.getHttpServer())
    .post('/api/v1/auth/refresh-token').send({ refreshToken });
  const reset = (resetToken: string) => request(app.getHttpServer())
    .post('/api/v1/auth/reset-password')
    .send({ resetToken, password: newPassword, passwordConfirmation: newPassword });
  async function issueResetGrant(phone: string): Promise<string> {
    await request(app.getHttpServer()).post('/api/v1/auth/forgot-password').send({ phone }).expect(201);
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp')
      .send({ phone, otp: getOtp(phone) }).expect(201);
    return response.body.data.resetToken as string;
  }

  it('rotates a refresh token once and revokes only the replayed family', async () => {
    const phone = `${phonePrefix}1`;
    await register(phone);
    const initial = await verifyRegistration(phone).expect(201);
    const other = await login(phone).expect(201);
    const token = initial.body.data.refreshToken as string;
    const results = await Promise.all([rotate(token), rotate(token)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 401]);
    expect(results.find(({ status }) => status === 401)?.body.error.code).toBe('REFRESH_TOKEN_REUSE');
    const replacement = results.find(({ status }) => status === 201)?.body.data.refreshToken as string;
    const rows = await dataSource.query(
      `SELECT id, token_hash, replaced_by, revoked_at FROM refresh_tokens
       WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
      [digest(token)],
    );
    const successor = rows.find((row: { token_hash: string }) => row.token_hash === digest(replacement));
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ token_hash: digest(token), replaced_by: successor.id, revoked_at: expect.any(Date) }),
      expect.objectContaining({ token_hash: digest(replacement), revoked_at: expect.any(Date) }),
    ]));
    await rotate(replacement).expect(401);
    await rotate(other.body.data.refreshToken as string).expect(201);
  });

  it('consumes a registration OTP once under concurrent verification', async () => {
    const phone = `${phonePrefix}2`;
    await register(phone);
    const results = await Promise.all([verifyRegistration(phone), verifyRegistration(phone)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 422]);
    const rows = await dataSource.query(
      `SELECT count(*)::int AS count FROM refresh_tokens
       WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, [phone],
    );
    expect(rows).toEqual([{ count: 1 }]);
  });

  it('persists concurrent OTP failures up to the configured maximum', async () => {
    const phone = `${phonePrefix}3`;
    await register(phone);
    const wrongOtp = getOtp(phone) === '100000' ? '100001' : '100000';
    const results = await Promise.all(Array.from({ length: 8 }, () =>
      request(app.getHttpServer()).post('/api/v1/auth/verify-otp')
        .send({ phone, otp: wrongOtp }).expect(422),
    ));
    expect(results.filter(({ body }) => body.error.code === 'OTP_INVALID')).toHaveLength(4);
    expect(results.filter(({ body }) => body.error.code === 'OTP_ATTEMPTS_EXCEEDED')).toHaveLength(4);
    const rows = await dataSource.query(
      'SELECT attempt_count, consumed_at FROM otp_challenges WHERE phone = $1', [phone],
    );
    expect(rows).toEqual([{ attempt_count: 5, consumed_at: null }]);
    await verifyRegistration(phone).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED'));
  });

  it('consumes a reset grant once and invalidates only the affected account sessions', async () => {
    const phone = `${phonePrefix}4`;
    await register(phone);
    await verifyRegistration(phone).expect(201);
    const initial = await login(phone).expect(201);
    const second = await login(phone).expect(201);
    const unrelatedPhone = `${phonePrefix}04`;
    await register(unrelatedPhone);
    const unrelated = await verifyRegistration(unrelatedPhone).expect(201);
    const me = (accessToken: string) => request(app.getHttpServer())
      .get('/api/v1/account/me').auth(accessToken, { type: 'bearer' });
    await me(initial.body.data.accessToken as string).expect(200);
    const grant = await issueResetGrant(phone);
    expect(grant).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const results = await Promise.all([reset(grant), reset(grant)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 422]);
    expect(results.find(({ status }) => status === 422)?.body.error.code).toBe('RESET_TOKEN_INVALID');
    expect(await dataSource.query(
      'SELECT consumed_at FROM password_reset_grants WHERE token_hash = $1', [digest(grant)],
    )).toEqual([{ consumed_at: expect.any(Date) }]);
    for (const previous of [initial, second]) {
      await me(previous.body.data.accessToken as string).expect(401);
      await rotate(previous.body.data.refreshToken as string).expect(401)
        .expect(({ body }) => expect(body.error.code).toBe('REFRESH_TOKEN_REUSE'));
    }
    await login(phone).expect(401);
    const fresh = await login(phone, newPassword).expect(201);
    await me(fresh.body.data.accessToken as string).expect(200);
    const replacement = await rotate(fresh.body.data.refreshToken as string).expect(201);
    await me(replacement.body.data.accessToken as string).expect(200);
    await me(unrelated.body.data.accessToken as string).expect(200);
    await rotate(unrelated.body.data.refreshToken as string).expect(201);
  });

  it('leaves no active refresh session issued concurrently with a password reset using old credentials', async () => {
    const phone = `${phonePrefix}5`;
    await register(phone);
    const initial = await verifyRegistration(phone).expect(201);
    const grant = await issueResetGrant(phone);
    const [resetResult, loginResult, refreshResult] = await Promise.all([
      reset(grant), login(phone), rotate(initial.body.data.refreshToken as string),
    ]);
    expect(resetResult.status).toBe(201);
    for (const result of [loginResult, refreshResult]) {
      expect([201, 401]).toContain(result.status);
      if (result.status === 201) {
        await request(app.getHttpServer()).get('/api/v1/account/me')
          .auth(result.body.data.accessToken as string, { type: 'bearer' }).expect(401);
        await rotate(result.body.data.refreshToken as string).expect(401);
      }
    }
    const rows = await dataSource.query(
      `SELECT count(*)::int AS count FROM refresh_tokens
       WHERE user_id = (SELECT id FROM users WHERE phone = $1) AND revoked_at IS NULL`, [phone],
    );
    expect(rows).toEqual([{ count: 0 }]);
  });

  it('rolls back rotation and password reset when the refresh write fails', async () => {
    const phone = `${phonePrefix}6`;
    await register(phone);
    const initial = await verifyRegistration(phone).expect(201);
    const token = initial.body.data.refreshToken as string;
    const grant = await issueResetGrant(phone);
    const [{ password_hash: originalHash }] = await dataSource.query(
      'SELECT password_hash FROM users WHERE phone = $1', [phone],
    );
    await dataSource.query(`
      CREATE FUNCTION reject_test_refresh_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Test refresh update failure'; END;
      $$;
      CREATE TRIGGER reject_test_refresh_update BEFORE UPDATE ON refresh_tokens
      FOR EACH ROW EXECUTE FUNCTION reject_test_refresh_update()
    `);
    try {
      await rotate(token).expect(500);
      await reset(grant).expect(500);
      expect(await dataSource.query(
        `SELECT token_hash, replaced_by, revoked_at FROM refresh_tokens
         WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, [phone],
      )).toEqual([{ token_hash: digest(token), replaced_by: null, revoked_at: null }]);
      expect(await dataSource.query('SELECT password_hash FROM users WHERE phone = $1', [phone]))
        .toEqual([{ password_hash: originalHash }]);
      expect(await dataSource.query(
        'SELECT consumed_at FROM password_reset_grants WHERE token_hash = $1', [digest(grant)],
      )).toEqual([{ consumed_at: null }]);
    } finally {
      await dataSource.query('DROP TRIGGER reject_test_refresh_update ON refresh_tokens');
      await dataSource.query('DROP FUNCTION reject_test_refresh_update()');
    }
    await reset(grant).expect(201);
    await rotate(token).expect(401);
  });

  it('issues one separately stored grant for concurrent recovery OTP verification', async () => {
    const phone = `${phonePrefix}7`;
    await register(phone);
    await verifyRegistration(phone).expect(201);
    await request(app.getHttpServer()).post('/api/v1/auth/forgot-password').send({ phone }).expect(201);
    const otp = getOtp(phone);
    const verifyRecovery = () => request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password/verify-otp').send({ phone, otp });
    const results = await Promise.all([verifyRecovery(), verifyRecovery()]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 422]);
    const grant = results.find(({ status }) => status === 201)?.body.data.resetToken as string;
    expect(await dataSource.query(
      `SELECT token_hash, consumed_at FROM password_reset_grants
       WHERE user_id = (SELECT id FROM users WHERE phone = $1)`, [phone],
    )).toEqual([{ token_hash: digest(grant), consumed_at: null }]);
    expect(await dataSource.query(
      "SELECT code_hash, consumed_at FROM otp_challenges WHERE phone = $1 AND purpose = 'PASSWORD_RESET'", [phone],
    )).toEqual([{
      code_hash: otpDigest('ab'.repeat(32), (await dataSource.query(
        'SELECT id FROM users WHERE phone = $1', [phone],
      ) as { id: string }[])[0].id, phone, 'PASSWORD_RESET', otp),
      consumed_at: expect.any(Date),
    }]);
    await reset(grant).expect(201);
  });

  const api = () => request(app.getHttpServer());
  const me = (token: string) => api().get('/api/v1/account/me').auth(token, { type: 'bearer' });
  const logout = (accessToken: string, refreshToken?: string) => api().post('/api/v1/auth/logout')
    .auth(accessToken, { type: 'bearer' }).send(refreshToken ? { refreshToken } : {});

  async function actor(suffix: number, role?: 'ADMIN' | 'SUPER_ADMIN') {
    const phone = `${phonePrefix}${suffix}`;
    await register(phone);
    const session = (await verifyRegistration(phone).expect(201)).body.data as {
      accessToken: string;
      refreshToken: string;
    };
    const [{ id }] = await dataSource.query('SELECT id FROM users WHERE phone = $1', [phone]) as { id: string }[];
    if (role) {
      await dataSource.query('INSERT INTO user_roles SELECT $1, id FROM roles WHERE name = $2', [id, role]);
    }
    return { id, phone, ...session };
  }

  it('seeds development accounts idempotently and enforces their management and lifecycle rules', async () => {
    const unrelated = await actor(37);
    const password = randomBytes(24).toString('base64url');
    const seedEnv = { NODE_ENV: 'test', DEV_SEED_ENABLED: 'true', DEV_SEED_PASSWORD: password };
    const source = app.get(DataSource);
    await expect(seedDevelopmentAccounts(source, { ...seedEnv, NODE_ENV: 'production' })).rejects.toThrow(/explicit opt-in/);
    await expect(seedDevelopmentAccounts(source, { ...seedEnv, DEV_SEED_ENABLED: 'false' })).rejects.toThrow(/explicit opt-in/);
    const ids = developmentAccounts.map(({ id }) => id);
    expect(await dataSource.query('SELECT count(*)::int AS count FROM users WHERE id = ANY($1)', [ids]))
      .toEqual([{ count: 0 }]);
    const unrelatedBefore = await dataSource.query('SELECT id, full_name, status, auth_version, updated_at FROM users WHERE id = $1', [unrelated.id]);
    expect(await seedDevelopmentAccounts(source, seedEnv)).toBe(6);
    const snapshot = () => dataSource.query(`
      SELECT u.id, u.phone, u.status, u.updated_at, u.password_hash,
        e.id AS employee_id, e.employee_code, e.job_title, e.is_active,
        array_agg(r.name ORDER BY r.name) AS roles
      FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
      LEFT JOIN employees e ON e.user_id = u.id WHERE u.id = ANY($1)
      GROUP BY u.id, e.id ORDER BY u.id`, [ids]) as Promise<{
      id: string; phone: string; roles: string[]; password_hash: string; employee_id: string | null;
      employee_code: string | null; job_title: string | null; is_active: boolean | null;
    }[]>;
    const original = await snapshot();
    expect(original).toHaveLength(6);
    for (const [index, account] of developmentAccounts.entries()) {
      const row = original[index];
      expect(row.id).toBe(account.id);
      expect(row.phone).toBe(account.phone);
      expect(row.roles).toEqual([...new Set(['CLIENT', account.role])].sort());
      expect(row.password_hash.startsWith('$2')).toBe(true);
      expect(row.password_hash === password).toBe(false);
      expect(row.employee_code).toBe(account.employee?.code ?? null);
      expect(row.job_title).toBe(account.employee?.jobTitle ?? null);
      expect(row.is_active).toBe(account.employee?.active ?? null);
    }
    expect(await seedDevelopmentAccounts(source, seedEnv)).toBe(0);
    expect(JSON.stringify(await snapshot()) === JSON.stringify(original)).toBe(true);
    expect(await dataSource.query('SELECT id, full_name, status, auth_version, updated_at FROM users WHERE id = $1', [unrelated.id]))
      .toEqual(unrelatedBefore);

    const sessions = await Promise.all(developmentAccounts.map(async (account) => {
      const response = await login(account.phone, password).expect(201);
      return response.body.data as { accessToken: string; refreshToken: string };
    }));
    const [client, root, admin, delivery, technician, support] = sessions;
    const admins = '/api/v1/admin/admins';
    const employees = '/api/v1/admin/employees';
    const read = (path: string, access: string) => api().get(path).auth(access, { type: 'bearer' });
    await read(admins, root.accessToken).expect(200);
    await read(employees, root.accessToken).expect(200);
    await read(employees, admin.accessToken).expect(200);
    await read(admins, admin.accessToken).expect(403);
    await api().post(admins).auth(admin.accessToken, { type: 'bearer' }).send({}).expect(403);
    await api().patch(`${admins}/${developmentAccounts[2].id}`)
      .auth(admin.accessToken, { type: 'bearer' }).send({ status: 'SUSPENDED' }).expect(403);
    await api().delete(`${admins}/${developmentAccounts[2].id}`)
      .auth(admin.accessToken, { type: 'bearer' }).expect(403);
    for (const session of [client, delivery, technician, support]) {
      await read(admins, session.accessToken).expect(403);
      await read(employees, session.accessToken).expect(403);
    }

    const employeePath = `${employees}/${original[3].employee_id!}`;
    await api().patch(employeePath).auth(root.accessToken, { type: 'bearer' })
      .send({ jobTitle: 'DELIVERY' }).expect(200);
    await api().delete(employeePath).auth(admin.accessToken, { type: 'bearer' }).expect(204);
    await read(employeePath, root.accessToken).expect(200)
      .expect(({ body }) => expect(body.data.isActive).toBe(false));
    await me(delivery.accessToken).expect(200);
    expect(await seedDevelopmentAccounts(source, seedEnv)).toBe(0);
    await read(employeePath, root.accessToken).expect(200)
      .expect(({ body }) => expect(body.data.isActive).toBe(false));

    const adminPath = `${admins}/${developmentAccounts[2].id}`;
    await api().patch(adminPath).auth(root.accessToken, { type: 'bearer' }).send({ status: 'SUSPENDED' }).expect(200);
    await read(employees, admin.accessToken).expect(401);
    await rotate(admin.refreshToken).expect(401);
    await api().patch(adminPath).auth(root.accessToken, { type: 'bearer' }).send({ status: 'ACTIVE' }).expect(200);
    await read(employees, admin.accessToken).expect(401);
    const fresh = (await login(developmentAccounts[2].phone, password).expect(201)).body.data as {
      accessToken: string; refreshToken: string;
    };
    await read(employees, fresh.accessToken).expect(200);
    await api().delete(adminPath).auth(root.accessToken, { type: 'bearer' }).expect(204);
    await read(adminPath, root.accessToken).expect(404);
    await me(fresh.accessToken).expect(401);
    await rotate(fresh.refreshToken).expect(401);
    await me(unrelated.accessToken).expect(200);
  }, 20_000);

  it('checks authentication, authorization, validation and preservation for every management operation', async () => {
    const root = await actor(31, 'SUPER_ADMIN');
    const admin = await actor(32, 'ADMIN');
    const client = await actor(33);
    const worker = await actor(34);
    const createWorker = await api().post('/api/v1/admin/employees').auth(admin.accessToken, { type: 'bearer' })
      .send({ userId: worker.id, employeeCode: 'MATRIX-EMPLOYEE', jobTitle: 'SUPPORT' }).expect(201);
    const employeeId = (createWorker.body.data as { id: string }).id;
    const workerToken = worker.accessToken;
    const missing = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const before = () => dataSource.query(`
      SELECT (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM employees) AS employees,
        (SELECT count(*)::int FROM user_roles) AS roles,
        (SELECT count(*)::int FROM refresh_tokens WHERE revoked_at IS NULL) AS live,
        (SELECT status FROM users WHERE id = $1) AS status,
        (SELECT is_active FROM employees WHERE id = $2) AS active,
        (SELECT full_name FROM users WHERE id = $1) AS name,
        (SELECT job_title FROM employees WHERE id = $2) AS title`, [admin.id, employeeId]);
    const original = await before();
    for (const resource of ['admins', 'employees']) {
      const adminResource = resource === 'admins';
      const path = '/api/v1/admin/' + resource;
      const id = adminResource ? admin.id : employeeId;
      const allowed = adminResource ? root.accessToken : admin.accessToken;
      const denied = adminResource ? [admin.accessToken, client.accessToken, workerToken] : [client.accessToken, workerToken];
      const create = adminResource
        ? { phone: `${phonePrefix}35`, fullName: 'Matrix Admin', password }
        : { userId: client.id, employeeCode: 'MATRIX-OTHER', jobTitle: 'SUPPORT' };
      const update = adminResource ? { fullName: 'Matrix update' } : { jobTitle: 'TECHNICIAN' };
      for (const [method, url, payload] of [
        ['get', path, undefined], ['post', path, create], ['get', path + '/' + id, undefined],
        ['patch', path + '/' + id, update], ['delete', path + '/' + id, undefined],
      ] as const) {
        const send = (token?: string) => {
          const operation = api()[method](url);
          if (token) operation.auth(token, { type: 'bearer' });
          return payload ? operation.send(payload) : operation;
        };
        await send().expect(401).expect(({ body }) => expect(body.error).toMatchObject({ code: 'UNAUTHORIZED' }));
        for (const token of denied) await send(token).expect(403)
          .expect(({ body }) => expect(body.error).toMatchObject({ code: 'FORBIDDEN' }));
      }
      await api().get(path).auth(allowed, { type: 'bearer' }).query({ limit: '0' }).expect(400);
      await api().post(path).auth(allowed, { type: 'bearer' }).send({}).expect(400);
      await api().patch(path + '/' + id).auth(allowed, { type: 'bearer' }).send({ roles: ['SUPER_ADMIN'] }).expect(400);
      for (const method of ['get', 'patch', 'delete'] as const) {
        await api()[method](path + '/bad-id').auth(allowed, { type: 'bearer' }).send({}).expect(400);
        await api()[method](path + '/' + missing).auth(allowed, { type: 'bearer' }).send({}).expect(404);
      }
    }
    await api().post('/api/v1/admin/employees').auth(admin.accessToken, { type: 'bearer' })
      .send({ userId: missing, employeeCode: 'MISSING-EMPLOYEE' }).expect(404);
    expect(await before()).toEqual(original);
  });

  it('checks account and address success shapes, missing authentication and write preservation', async () => {
    const owner = await actor(36);
    const other = await actor(38);
    const profile = '/api/v1/account/me';
    const addresses = '/api/v1/account/addresses';
    const missing = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const addr = { city: 'Damascus', area: 'Central', isDefault: true };
    const auth = { type: 'bearer' } as const;
    const created = await api().post(addresses).auth(owner.accessToken, auth).send(addr).expect(201);
    expect(Object.keys(created.body.data).sort()).toEqual([
      'id', 'userId', 'addressType', 'label', 'city', 'area', 'street', 'isDefault', 'createdAt',
      'recipientName', 'recipientPhone', 'country', 'building', 'floor', 'apartment',
      'latitude', 'longitude', 'additionalDirections',
    ].sort());
    const path = addresses + '/' + (created.body.data as { id: string }).id;
    const ownerState = () => dataSource.query('SELECT full_name, updated_at FROM users WHERE id = $1', [owner.id]);
    const addressState = () => dataSource.query('SELECT id, city, area, is_default FROM addresses WHERE user_id = $1', [owner.id]);
    const before = [await ownerState(), await addressState()];
    for (const [method, url] of [['get', profile], ['patch', profile], ['get', addresses], ['post', addresses],
      ['patch', path], ['delete', path], ['post', '/api/v1/auth/logout']] as const) {
      await api()[method](url).expect(401).expect(({ body }) => expect(body.error).toMatchObject({ code: 'UNAUTHORIZED' }));
    }
    await api().patch(profile).auth(owner.accessToken, auth).send({ fullName: 42 }).expect(400);
    await api().post(addresses).auth(owner.accessToken, auth).send({ ...addr, area: null }).expect(400);
    await api().patch(path).auth(owner.accessToken, auth).send({ isDefault: null }).expect(400);
    for (const method of ['patch', 'delete'] as const) {
      await api()[method](path).auth(other.accessToken, auth).send({}).expect(403);
      await api()[method](addresses + '/' + missing).auth(owner.accessToken, auth).send({}).expect(403);
      await api()[method](addresses + '/bad-id').auth(owner.accessToken, auth).send({}).expect(400);
    }
    expect([await ownerState(), await addressState()]).toEqual(before);
    await api().get(profile).auth(owner.accessToken, auth).expect(200).expect(({ body }) =>
      expect(body.data).toEqual({ id: owner.id, fullName: expect.any(String), phone: owner.phone,
        status: 'ACTIVE', phoneVerifiedAt: expect.any(String), provider: null }));
    await api().patch(profile).auth(owner.accessToken, auth).send({ fullName: 'Updated Account' }).expect(200)
      .expect(({ body }) => expect(body.data.fullName).toBe('Updated Account'));
    const list = await api().get(addresses).auth(owner.accessToken, auth).expect(200);
    expect(Object.keys(list.body.data[0]).sort()).toEqual(Object.keys(created.body.data).sort());
    await api().patch(path).auth(owner.accessToken, auth).send({ label: 'Updated' }).expect(200)
      .expect(({ body }) => expect(Object.keys(body.data).sort()).toEqual(Object.keys(list.body.data[0]).sort()));
    await api().delete(path).auth(owner.accessToken, auth).expect(200, { data: null });
    expect(await addressState()).toEqual([]);
  });

  it('validates every public authentication body and rejects unknown credentials without account writes', async () => {
    const missing = `${phonePrefix}39`;
    const registerBody = { phone: missing, fullName: 'Unused Fixture', password, passwordConfirmation: password };
    const authPath = '/api/v1/auth/';
    const counts = () => dataSource.query(`
      SELECT (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM otp_challenges) AS otp,
        (SELECT count(*)::int FROM password_reset_grants) AS grants,
        (SELECT count(*)::int FROM refresh_tokens WHERE revoked_at IS NULL) AS live`);
    const before = await counts();
    for (const route of ['register', 'verify-otp', 'resend-otp', 'login', 'forgot-password',
      'forgot-password/verify-otp', 'reset-password', 'refresh-token']) {
      await api().post(authPath + route).send({}).expect(400)
        .expect(({ body }) => expect(body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: expect.any(Array) }));
    }
    await api().post(authPath + 'register').send({ ...registerBody, passwordConfirmation: newPassword }).expect(422)
      .expect(({ body }) => expect(body.error.code).toBe('PASSWORD_MISMATCH'));
    for (const route of ['verify-otp', 'forgot-password/verify-otp']) {
      await api().post(authPath + route).send({ phone: missing, otp: '000000' }).expect(422)
        .expect(({ body }) => expect(body.error.code).toBe('OTP_INVALID'));
    }
    await login(missing).expect(401).expect(({ body }) => expect(body.error.code).toBe('INVALID_CREDENTIALS'));
    await rotate('x'.repeat(64)).expect(401).expect(({ body }) => expect(body.error.code).toBe('REFRESH_TOKEN_INVALID'));
    await reset('x'.repeat(64)).expect(422).expect(({ body }) => expect(body.error.code).toBe('RESET_TOKEN_INVALID'));
    await api().post(authPath + 'resend-otp').send({ phone: missing, purpose: 'REGISTER' }).expect(201)
      .expect(({ body }) => expect(body.data).toEqual({
        message: 'If this phone number is eligible, an OTP will be sent.', expiresIn: 300, resendAvailableIn: 0,
      }));
    await api().post(authPath + 'forgot-password').send({ phone: missing }).expect(201)
      .expect(({ body }) => expect(body.data).toEqual({
        message: 'If this phone number is eligible, an OTP will be sent.', expiresIn: 300, resendAvailableIn: 60,
      }));
    expect(await counts()).toEqual(before);
  });

  it('checks public health and the Redis unavailable response against live dependencies', async () => {
    await api().get('/api/v1/health').expect(200, { data: { status: 'ok', postgres: 'up', redis: 'up' } });
    const redis = app.get<Redis>(REDIS_CLIENT);
    const ended = new Promise<void>((resolve) => redis.once('end', resolve));
    redis.disconnect();
    await ended;
    try {
      await api().get('/api/v1/health').expect(503, {
        error: { code: 'SERVICE_UNAVAILABLE', message: 'One or more dependencies are unavailable',
          details: { postgres: 'up', redis: 'down' } },
      });
    } finally {
      await redis.connect();
    }
  });

  it('authenticates only well-formed HS256 JWTs for currently eligible accounts', async () => {
    const user = await actor(81);
    const deleted = await actor(82);
    await me(user.accessToken).expect(200);
    const jwt = new JwtService();
    const secret = process.env.JWT_ACCESS_SECRET!;
    const claims = { sub: user.id, roles: ['CLIENT'], permissions: [], employeeId: null };
    const sign = (payload: object, options = {}) => jwt.sign(payload, { secret, expiresIn: 900, ...options });
    await me(sign({ ...claims, provider: true })).expect(200);
    const invalidTokens = [
      'not-a-jwt',
      sign(claims, { secret: 'wrong-test-signing-secret-xxxxxxxxxxxx' }),
      sign(claims, { algorithm: 'HS384' }),
      jwt.sign(claims, { secret }),
      sign(claims, { noTimestamp: true }),
      sign(claims, { expiresIn: -1 }),
      sign({ ...claims, sub: 'bad-id' }),
      sign({ ...claims, roles: ['PROVIDER'] }),
      sign({ ...claims, permissions: [17] }),
      sign({ ...claims, employeeId: 10 }),
      sign({ ...claims, provider: 'true' }),
      sign({ ...claims, extra: true }),
    ];
    for (const token of invalidTokens) await me(token).expect(401);
    await dataSource.query("UPDATE users SET status = 'SUSPENDED' WHERE id = $1", [user.id]);
    await me(user.accessToken).expect(401);
    await dataSource.query('DELETE FROM users WHERE id = $1', [deleted.id]);
    await me(deleted.accessToken).expect(401);
  });

  it('uses current role and permission grants on every protected request', async () => {
    const user = await actor(83);
    const endpoint = '/api/v1/admin/employees';
    const list = (token: string) => api().get(endpoint).auth(token, { type: 'bearer' });
    const jwt = new JwtService();
    const staleClaims = jwt.sign({
      sub: user.id, roles: ['ADMIN'], permissions: ['admin.employees.manage'], employeeId: null,
    }, { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 900 });
    await list(staleClaims).expect(403);
    await dataSource.query("INSERT INTO user_roles SELECT $1, id FROM roles WHERE name = 'ADMIN'", [user.id]);
    await list(staleClaims).expect(200);
    await dataSource.query(`DELETE FROM role_permissions
      WHERE role_id = (SELECT id FROM roles WHERE name = 'ADMIN')
      AND permission_id = (SELECT id FROM permissions WHERE name = 'admin.employees.manage')`);
    try {
      await list(staleClaims).expect(403);
    } finally {
      await dataSource.query(`INSERT INTO role_permissions
        SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
        WHERE r.name = 'ADMIN' AND p.name = 'admin.employees.manage'`);
    }
    await dataSource.query("DELETE FROM user_roles WHERE user_id = $1 AND role_id = (SELECT id FROM roles WHERE name = 'ADMIN')", [user.id]);
    await list(staleClaims).expect(403);
  });

  it('enforces the Admin account management matrix through HTTP', async () => {
    const root = await actor(84, 'SUPER_ADMIN');
    const admin = await actor(85, 'ADMIN');
    const path = '/api/v1/admin/admins';
    const input = { phone: `${phonePrefix}86`, fullName: 'Managed Admin', password };
    await api().post(path).auth(admin.accessToken, { type: 'bearer' }).send(input).expect(403);
    const created = await api().post(path).auth(root.accessToken, { type: 'bearer' }).send(input).expect(201);
    const id = created.body.data.id as string;
    expect(created.body.data).not.toHaveProperty('passwordHash');
    await api().get(path).auth(root.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id })])));
    await api().get(`${path}/${id}`).auth(root.accessToken, { type: 'bearer' }).expect(200);
    const update = { fullName: 'Updated Admin' };
    await api().patch(`${path}/${id}`).auth(root.accessToken, { type: 'bearer' }).send(update).expect(200)
      .expect(({ body }) => expect(body.data.fullName).toBe(update.fullName));
    for (const target of [id, admin.id, root.id]) {
      await api().get(`${path}/${target}`).auth(admin.accessToken, { type: 'bearer' }).expect(403);
      await api().patch(`${path}/${target}`).auth(admin.accessToken, { type: 'bearer' }).send(update).expect(403);
      await api().delete(`${path}/${target}`).auth(admin.accessToken, { type: 'bearer' }).expect(403);
    }
    await api().delete(`${path}/${root.id}`).auth(root.accessToken, { type: 'bearer' }).expect(404);
    await api().patch('/api/v1/account/me').auth(admin.accessToken, { type: 'bearer' })
      .send({ roles: ['SUPER_ADMIN'], permissions: ['admin.accounts.manage'] }).expect(400);
    await api().delete(`${path}/${id}`).auth(root.accessToken, { type: 'bearer' }).expect(204);
    await api().get(`${path}/${id}`).auth(root.accessToken, { type: 'bearer' }).expect(404);
  });

  it('lets both management roles manage employees while job titles grant no admin authority', async () => {
    const root = await actor(87, 'SUPER_ADMIN');
    const admin = await actor(88, 'ADMIN');
    const path = '/api/v1/admin/employees';
    for (const [index, manager] of [admin, root].entries()) {
      const worker = await actor(89 + index);
      const input = { userId: worker.id, employeeCode: `EMP-${worker.id}`, jobTitle: 'DELIVERY' };
      await api().post(path).auth(worker.accessToken, { type: 'bearer' }).send(input).expect(403);
      await api().post(path).auth(manager.accessToken, { type: 'bearer' })
        .send({ userId: worker.id }).expect(400);
      const created = await api().post(path).auth(manager.accessToken, { type: 'bearer' }).send(input).expect(201);
      const employeeId = created.body.data.id as string;
      await api().get(path).auth(manager.accessToken, { type: 'bearer' }).expect(200);
      await api().get(`${path}/${employeeId}`).auth(manager.accessToken, { type: 'bearer' }).expect(200);
      await api().patch(`${path}/${employeeId}`).auth(manager.accessToken, { type: 'bearer' })
        .send({ jobTitle: 'TECHNICIAN' }).expect(200);
      await api().get(path).auth(worker.accessToken, { type: 'bearer' }).expect(403);
      await api().delete(`${path}/${employeeId}`).auth(manager.accessToken, { type: 'bearer' }).expect(204);
      await api().get(`${path}/${employeeId}`).auth(manager.accessToken, { type: 'bearer' })
        .expect(200).expect(({ body }) => expect(body.data.isActive).toBe(false));
    }
    await api().post(path).auth(admin.accessToken, { type: 'bearer' })
      .send({ userId: root.id, employeeCode: 'INVALID-PRIVILEGED' }).expect(403);
  });

  it('rejects invalid UUIDs before inventory and management lookups while preserving valid requests', async () => {
    const owner = await actor(22);
    const admin = await actor(23, 'ADMIN');
    const root = await actor(24, 'SUPER_ADMIN');
    const missing = '00000000-0000-4000-8000-000000000001';
    const invoke = (token: string, method: 'get' | 'patch' | 'post' | 'delete', path: string, body?: object) => {
      const request = api()[method]('/api/v1' + path).auth(token, { type: 'bearer' });
      return body ? request.send(body) : request;
    };
    const check = async (
      token: string, method: 'get' | 'patch' | 'post' | 'delete', path: string,
      id: string, body?: object, notFound = 404, success = 200,
    ) => {
      const send = (value: string) => invoke(token, method, path.replace(':id', value), body);
      for (const bad of ['invalid-id', '%20']) {
        await send(bad).expect(400).expect(({ body }) =>
          expect(body.error).toMatchObject({ message: expect.stringMatching(/uuid is expected/i) }),
        );
      }
      await send(missing).expect(notFound);
      return (await send(id).expect(success)).body.data;
    };
    const adminToken = admin.accessToken;
    const ownerToken = owner.accessToken;
    const rootToken = root.accessToken;
    const category = (await invoke(adminToken, 'post', '/admin/categories', { name: 'UUID audit category' }).expect(201)).body.data;
    const product = (await invoke(adminToken, 'post', '/admin/products',
      { categoryId: category.id, name: 'UUID audit product' }).expect(201)).body.data;
    const variant = (await invoke(adminToken, 'post', '/admin/products/' + product.id + '/variants',
      { name: 'UUID audit variant' }).expect(201)).body.data;
    const createUnit = async (title: string) => (await invoke(ownerToken, 'post', '/units',
      { variantId: variant.id, title, rentalPrice: 50 }).expect(201)).body.data;
    const unit = await createUnit('UUID audit unit');
    await check(ownerToken, 'get', '/units/:id', unit.id);
    await check(ownerToken, 'patch', '/units/:id', unit.id, { title: 'Updated UUID audit unit' }, 403);
    await check(adminToken, 'patch', '/admin/units/:id/review', unit.id, { status: 'APPROVED' });
    const price = await check(ownerToken, 'post', '/units/:id/price-reviews', unit.id,
      { requestedPrice: 60 }, 403, 201);
    await check(adminToken, 'patch', '/admin/unit-price-reviews/:id', price.id, { status: 'APPROVED' });
    await check(adminToken, 'patch', '/admin/units/:id/shipment/in-transit', unit.id);
    await check(adminToken, 'patch', '/admin/units/:id/receive', unit.id);
    expect(await dataSource.query('SELECT rental_price, shipment_status FROM units WHERE id = $1', [unit.id]))
      .toEqual([{ rental_price: '60.00', shipment_status: 'RECEIVED' }]);
    const retire = await createUnit('UUID audit retire');
    await check(ownerToken, 'delete', '/units/:id', retire.id, undefined, 403);

    const employee = (await invoke(adminToken, 'post', '/admin/employee-accounts',
      { fullName: 'UUID audit employee', phone: phonePrefix + '26', initialPassword: password,
        employeeCode: 'UUID-AUDIT' }).expect(201)).body.data;
    await check(adminToken, 'get', '/admin/employee-accounts/:id', employee.id);
    await check(adminToken, 'patch', '/admin/employee-accounts/:id', employee.id, { jobTitle: 'DELIVERY' });
    await check(adminToken, 'patch', '/admin/employee-accounts/:id/status', employee.id, { status: 'SUSPENDED' });
    await check(adminToken, 'delete', '/admin/employee-accounts/:id', employee.id);
    const managed = (await invoke(rootToken, 'post', '/super-admin/admins',
      { fullName: 'UUID audit admin', phone: phonePrefix + '25', initialPassword: password }).expect(201)).body.data;
    await check(rootToken, 'get', '/super-admin/admins/:id', managed.id);
    await check(rootToken, 'patch', '/super-admin/admins/:id', managed.id, { fullName: 'Updated UUID admin' });
    await check(rootToken, 'patch', '/super-admin/admins/:id/status', managed.id, { status: 'SUSPENDED' });
    await check(rootToken, 'delete', '/super-admin/admins/:id', managed.id);
    await invoke(adminToken, 'patch', '/admin/units//receive').expect(404);
  }, 30000);

  it('commits only one of two independent clients competing for the same physical unit', async () => {
    const clients = [await actor(27), await actor(99)];
    const admin = await actor(30, 'ADMIN');
    const bearer = { type: 'bearer' as const };
    const units = await dataSource.query<Array<{ id: string }>>(`
      WITH category AS (
        INSERT INTO categories (name, slug) VALUES ('Race fixture', 'race-fixture') RETURNING id
      ), product AS (
        INSERT INTO products (category_id, name) SELECT id, 'Race fixture' FROM category RETURNING id
      ), variant AS (
        INSERT INTO product_variants (product_id, name) SELECT id, 'Race fixture' FROM product RETURNING id
      ), policy AS (
        INSERT INTO insurance_policies (variant_id, insurance_amount) SELECT id, 25 FROM variant
      )
      INSERT INTO units (variant_id, rental_price, approval_status, shipment_status, company_received_at, ownership_type)
      SELECT id, 100, 'APPROVED', 'RECEIVED', now(), 'COMPANY_OWNED'
      FROM variant CROSS JOIN generate_series(1, 50) RETURNING id
    `);
    const [zone] = await dataSource.query("SELECT id FROM delivery_zones WHERE name = 'Damascus'");
    const location = { city: 'Race Fixture City', area: 'Race Fixture Area' };
    await api().post('/api/v1/admin/delivery-zones/' + zone.id + '/areas')
      .auth(admin.accessToken, bearer).send(location).expect(201);
    const addresses = await Promise.all(clients.map(async (client) => {
      const { body } = await api().post('/api/v1/account/addresses').auth(client.accessToken, bearer).send(location).expect(201);
      return body.data.id as string;
    }));
    const rental = { rentalStart: '2031-02-01T10:00:00Z', rentalEnd: '2031-02-03T10:00:00Z' };
    const cart = '/api/v1/cart';
    const quotes = '/api/v1/quotes';

    for (const [index, unit] of units.slice(0, 10).entries()) {
      const paymentMethod = index % 2 === 0 ? 'CASH' : 'ONLINE_MOCK';
      const candidates = await Promise.all(clients.map(async (client, clientIndex) => {
        await api().post('/api/v1/availability/check').auth(client.accessToken, bearer)
          .send({ ...rental, unitIds: [unit.id] }).expect(201)
          .expect(({ body }) => expect(body.data.units).toEqual([{ unitId: unit.id, available: true, code: null }]));
        const { body } = await api().post(cart + '/items').auth(client.accessToken, bearer)
          .send({ ...rental, unitId: unit.id }).expect(201);
        const item = cart + '/items/' + body.data.items[0].id;
        await api().patch(item).auth(client.accessToken, bearer)
          .send({ deliveryAddressId: addresses[clientIndex] }).expect(200);
        const quote = await api().post(quotes).auth(client.accessToken, bearer).expect(201);
        return { client, item, quoteId: quote.body.data.id as string, key: `race-${index}-${clientIndex}` };
      }));
      const submit = (candidate: typeof candidates[number], method = paymentMethod) =>
        api().post(quotes + '/' + candidate.quoteId + '/confirm').auth(candidate.client.accessToken, bearer)
          .set('Idempotency-Key', candidate.key).send({ paymentMethod: method });
      const responses = await Promise.all(candidates.map((candidate) => submit(candidate)));
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
      const winnerIndex = responses.findIndex(({ status }) => status === 201);
      const winner = candidates[winnerIndex];
      const loser = candidates[1 - winnerIndex];
      const result = responses[winnerIndex].body.data;
      expect(responses[1 - winnerIndex].body.error.message).toBe('UNIT_NOT_AVAILABLE');
      const checkAvailability = (dates: typeof rental) =>
        api().post('/api/v1/availability/check').auth(loser.client.accessToken, bearer)
          .send({ ...dates, unitIds: [unit.id] }).expect(201);
      const [overlap, before, after] = await Promise.all([
        checkAvailability(rental),
        checkAvailability({ rentalStart: '2031-02-01T09:00:00Z', rentalEnd: rental.rentalStart }),
        checkAvailability({ rentalStart: rental.rentalEnd, rentalEnd: '2031-02-03T11:00:00Z' }),
      ]);
      expect(overlap.body.data.units).toEqual([{ unitId: unit.id, available: false, code: 'UNIT_NOT_AVAILABLE' }]);
      for (const adjacent of [before, after]) {
        expect(adjacent.body.data.units).toEqual([{ unitId: unit.id, available: true, code: null }]);
      }
      await submit(loser).expect(409)
        .expect(({ body }) => expect(body.error.message).toBe('UNIT_NOT_AVAILABLE'));
      const replays = await Promise.all(Array.from({ length: 3 }, () => submit(winner).expect(201)));
      expect(replays.map(({ body }) => body.data)).toEqual([result, result, result]);
      await submit(winner, paymentMethod === 'CASH' ? 'ONLINE_MOCK' : 'CASH').expect(409)
        .expect(({ body }) => expect(body.error.message).toBe('IDEMPOTENCY_KEY_REUSED'));

      expect(await dataSource.query(`
        SELECT o.id, o.user_id, count(DISTINCT p.id)::int AS payments,
          count(DISTINCT b.id)::int AS blocks, count(DISTINCT t.id)::int AS tasks
        FROM orders o
        JOIN order_lines l ON l.order_id=o.id JOIN order_items i ON i.order_line_id=l.id
        JOIN payments p ON p.order_id=o.id JOIN unit_blocks b ON b.order_item_id=i.id
        JOIN order_tasks t ON t.order_item_id=i.id
        WHERE o.quote_id=$1 GROUP BY o.id
      `, [winner.quoteId])).toEqual([{ id: result.orderId, user_id: winner.client.id, payments: 1, blocks: 1, tasks: 2 }]);
      expect(await dataSource.query(
        'SELECT to_status, changed_by FROM order_status_history WHERE order_id=$1', [result.orderId],
      )).toEqual([{ to_status: 'PENDING', changed_by: winner.client.id }]);
      expect(await dataSource.query('SELECT id FROM orders WHERE quote_id=$1', [loser.quoteId])).toEqual([]);
      expect(await dataSource.query(`
        SELECT (SELECT count(*)::int FROM orders WHERE user_id=ANY($1::uuid[])) AS orders,
          (SELECT count(*)::int FROM payments WHERE user_id=ANY($1::uuid[])) AS payments,
          (SELECT count(*)::int FROM order_tasks t JOIN order_items i ON i.id=t.order_item_id
           JOIN order_lines l ON l.id=i.order_line_id JOIN orders o ON o.id=l.order_id
           WHERE o.user_id=ANY($1::uuid[])) AS tasks,
          (SELECT count(*)::int FROM notifications WHERE user_id=ANY($1::uuid[])) AS notifications
      `, [clients.map(({ id }) => id)])).toEqual([{
        orders: index + 1, payments: index + 1, tasks: (index + 1) * 2,
        notifications: index + 1 + Math.floor((index + 1) / 2),
      }]);
      expect(await dataSource.query('SELECT status FROM checkout_quotes WHERE id=$1', [loser.quoteId])).toEqual([{ status: 'PENDING' }]);
      expect(await dataSource.query('SELECT id FROM idempotency_keys WHERE actor_user_id=$1 AND idempotency_key=$2', [loser.client.id, loser.key]))
        .toEqual([]);
      expect(await dataSource.query('SELECT count(*)::int AS count FROM unit_blocks WHERE unit_id=$1', [unit.id]))
        .toEqual([{ count: 1 }]);
      await api().get('/api/v1/orders/' + result.orderId).auth(winner.client.accessToken, bearer).expect(200);
      await Promise.all(candidates.map(({ client, item }) => api().delete(item).auth(client.accessToken, bearer).expect(200)));
    }
  }, 120000);

  it('integrates cart and atomic checkout with CASH and ONLINE_MOCK delivery through CLOSED', async () => {
    const customer = await actor(15);
    customer.accessToken = (await login(customer.phone).expect(201)).body.data.accessToken;
    const outsider = await actor(16);
    const admin = await actor(17, 'ADMIN');
    const bearer = { type: 'bearer' as const };
    const [{ unitId, variantId, categoryId, productId }] = await dataSource.query<Array<{
      unitId: string; variantId: string; categoryId: string; productId: string;
    }>>(`
      WITH category AS (
        INSERT INTO categories (name, slug) VALUES ('Quote integration', 'quote-integration') RETURNING id
      ), product AS (
        INSERT INTO products (category_id, name) SELECT id, 'Quote fixture' FROM category RETURNING id
      ), variant AS (
        INSERT INTO product_variants (product_id, name) SELECT id, 'Quote fixture' FROM product RETURNING id
      ), policy AS (
        INSERT INTO insurance_policies (variant_id, insurance_amount) SELECT id, 25 FROM variant
      )
      INSERT INTO units (owner_user_id, variant_id, rental_price, approval_status, shipment_status, company_received_at)
      SELECT $1, id, 100, 'APPROVED', 'RECEIVED', now() FROM variant RETURNING id AS "unitId", variant_id AS "variantId",
        (SELECT id FROM category) AS "categoryId", (SELECT id FROM product) AS "productId"
    `, [outsider.id]);
    await api().get('/api/v1/categories').expect(200).expect(({ body }) =>
      expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: categoryId })])),
    );
    await api().get('/api/v1/categories/' + categoryId).expect(200);
    await api().get('/api/v1/products').query({ categoryId }).expect(200).expect(({ body }) =>
      expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: productId })])),
    );
    await api().get('/api/v1/products').query({ categoryId: 'invalid' }).expect(400);
    await api().get('/api/v1/admin/products').auth(admin.accessToken, bearer).query({ categoryId }).expect(200);
    await api().get('/api/v1/admin/products').auth(admin.accessToken, bearer).query({ categoryId: 'invalid' }).expect(400);
    await api().get('/api/v1/products/' + productId).expect(200);
    await api().get('/api/v1/units').auth(customer.accessToken, bearer).expect(200);
    await api().get('/api/v1/units/' + unitId).auth(customer.accessToken, bearer).expect(200);
    const [zone] = await dataSource.query<Array<{ id: string; delivery_fee: string }>>(
      "SELECT id, delivery_fee FROM delivery_zones WHERE name = 'Damascus'",
    );
    await api().post('/api/v1/admin/delivery-zones/' + zone.id + '/areas').auth(admin.accessToken, bearer)
      .send({ city: 'Quote Test City', area: 'Quote Test Area' }).expect(201);
    const { body: { data: address } } = await api().post('/api/v1/account/addresses').auth(customer.accessToken, bearer)
      .send({ city: 'Quote Test City', area: 'Quote Test Area' }).expect(201);
    const cart = '/api/v1/cart';
    const quotes = '/api/v1/quotes';
    const rental = { rentalStart: '2031-02-01T10:00:00Z', rentalEnd: '2031-02-03T10:00:00Z' };
    const availability = '/api/v1/availability';
    await api().post(quotes).auth(customer.accessToken, bearer).expect(422);
    await api().get(cart).auth(customer.accessToken, bearer).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await api().post(availability + '/check').auth(customer.accessToken, bearer)
      .send({ ...rental, unitIds: [unitId] }).expect(201)
      .expect(({ body }) => expect(body.data.units).toEqual([{ unitId, available: true, code: null }]));
    await api().post(availability + '/check').auth(outsider.accessToken, bearer)
      .send({ ...rental, unitIds: [unitId] }).expect(201)
      .expect(({ body }) => expect(body.data.units[0].code).toBe('OWNER_SELF_RENTAL'));
    const add = () => api().post(cart + '/items').auth(customer.accessToken, bearer).send({ ...rental, unitId });
    const first = await add().expect(201);
    const itemPath = (id: string) => cart + '/items/' + id;
    await api().delete(itemPath(first.body.data.items[0].id)).auth(customer.accessToken, bearer).expect(200);
    const second = await add().expect(201);
    const item = itemPath(second.body.data.items[0].id);
    await api().patch(item).auth(outsider.accessToken, bearer).send({ deliveryAddressId: address.id }).expect(404);
    await api().patch(item).auth(customer.accessToken, bearer).send({ deliveryAddressId: address.id }).expect(200);
    await api().patch(cart).auth(customer.accessToken, bearer).send({ technicianRequested: false }).expect(200);
    await api().get(availability + '/cart').auth(customer.accessToken, bearer).expect(200)
      .expect(({ body }) => expect(body.data.units).toEqual([expect.objectContaining({ unitId, available: true })]));
    await api().post(quotes).expect(401);
    const { body: { data: quote } } = await api().post(quotes).auth(customer.accessToken, bearer).expect(201);
    expect(quote).toMatchObject({
      status: 'PENDING', rentalTotal: '200.00', insuranceTotal: '25.00', deliveryFee: zone.delivery_fee,
      items: [{ unitId, rentalAmount: '200.00', insuranceAmount: '25.00', ownerAmount: '170.00' }],
    });
    await api().get(quotes + '/' + quote.id).auth(customer.accessToken, bearer).expect(200)
      .expect(({ body }) => expect(body.data).toEqual(quote));
    await api().get(quotes + '/' + quote.id).auth(outsider.accessToken, bearer).expect(404);
    await api().get(quotes + '/invalid').auth(customer.accessToken, bearer).expect(400);
    expect(await dataSource.query('SELECT total_amount, user_id FROM checkout_quotes WHERE id = $1', [quote.id]))
      .toEqual([{ total_amount: quote.totalAmount, user_id: customer.id }]);
    expect(await dataSource.query('SELECT unit_id FROM quote_items WHERE quote_id = $1', [quote.id]))
      .toEqual([{ unit_id: unitId }]);
    expect(await dataSource.query('SELECT id FROM unit_blocks WHERE unit_id = $1', [unitId])).toEqual([]);
    expect(await dataSource.query('SELECT id FROM orders WHERE quote_id = $1', [quote.id])).toEqual([]);
    const packagePath = '/api/v1/account/packages';
    const { body: { data: kit } } = await api().post(packagePath).auth(customer.accessToken, bearer)
      .send({ name: 'Quote integration kit', items: [{ variantId, quantity: 1 }] }).expect(201);
    await api().get(packagePath + '/' + kit.id).auth(outsider.accessToken, bearer).expect(404);
    await api().get(packagePath + '/' + kit.id).auth(customer.accessToken, bearer).expect(200);
    const packageSelection = { packageItemId: kit.items[0].id, unitId };
    const packageDates = { rentalStart: '2031-02-04T10:00:00Z', rentalEnd: '2031-02-05T10:00:00Z' };
    await api().post(cart + '/packages').auth(customer.accessToken, bearer).send({
      packageId: kit.id, ...packageDates, units: [packageSelection, packageSelection],
    }).expect(422).expect(({ body }) => expect(body.error.code).toBe('PACKAGE_SELECTION_INVALID'));
    await api().post(cart + '/packages').auth(customer.accessToken, bearer).send({
      packageId: kit.id, ...packageDates, units: [packageSelection],
    }).expect(201).expect(({ body }) =>
      expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ package: { id: kit.id,
        name: 'Quote integration kit', packageType: 'CUSTOM' } })])),
    );
    expect(await dataSource.query('SELECT id FROM unit_blocks WHERE unit_id = $1', [unitId])).toEqual([]);

    const clerk = await actor(18);
    await dataSource.query(
      "DELETE FROM user_roles WHERE user_id = $1 AND role_id = (SELECT id FROM roles WHERE name = 'CLIENT')",
      [admin.id],
    );
    const authenticated = (token: string) => ({ token, options: bearer });
    const client = authenticated(customer.accessToken);
    const { body: { data: employee } } = await api().post('/api/v1/admin/employees')
      .auth(admin.accessToken, bearer).send({ userId: clerk.id, employeeCode: 'CHECKOUT-E2E' }).expect(201);
    const [{ id: companyLocationId }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO company_locations(name,city,area,street) VALUES ('Checkout warehouse','City','Area','Street') RETURNING id",
    );
    const [{ id: otherUnit }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO units(owner_user_id,variant_id,rental_price,approval_status,shipment_status,company_received_at)
       VALUES ($1,$2,100,'APPROVED','RECEIVED',now()) RETURNING id`, [admin.id, variantId],
    );
    const [{ id: companyUnit }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO units(variant_id,rental_price,approval_status,shipment_status,company_received_at,ownership_type)
       VALUES ($1,100,'APPROVED','RECEIVED',now(),'COMPANY_OWNED') RETURNING id`, [variantId],
    );
    const createQuote = () => api().post(quotes).auth(client.token, client.options).expect(201);
    const confirm = (quoteId: string, method: 'CASH' | 'ONLINE_MOCK', key: string, token = customer.accessToken) =>
      api().post(quotes + '/' + quoteId + '/confirm').auth(token, bearer)
        .set('Idempotency-Key', key).send({ paymentMethod: method });
    const [{ id: expired }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO checkout_quotes (user_id, cart_id, quote_token, rental_total, insurance_total, delivery_zone_id,
          delivery_fee, total_amount, expires_at, created_at)
       SELECT user_id, cart_id, 'expired-fixture-' || id, rental_total, insurance_total, delivery_zone_id,
          delivery_fee, total_amount, clock_timestamp() - interval '1 second', clock_timestamp() - interval '30 minutes 1 second'
       FROM checkout_quotes WHERE id = $1 RETURNING id`, [quote.id],
    );
    await confirm(expired, 'CASH', 'checkout-expired').expect(409)
      .expect(({ body }) => expect(body.error.message).toBe('QUOTE_EXPIRED'));
    const [{ lifetime }] = await dataSource.query<Array<{ lifetime: number }>>(
      'SELECT EXTRACT(epoch FROM expires_at - created_at)::int AS lifetime FROM checkout_quotes WHERE id = $1', [quote.id],
    );
    expect(lifetime).toBe(1800);
    const emptyCart = async () => {
      const current = await api().get(cart).auth(customer.accessToken, bearer).expect(200);
      for (const entry of current.body.data.items) {
        await api().delete(itemPath(entry.id)).auth(customer.accessToken, bearer).expect(200);
      }
    };
    await emptyCart();
    await api().get(quotes + '/' + quote.id).auth(customer.accessToken, bearer).expect(200)
      .expect(({ body }) => expect(body.data).toEqual(quote));

    for (const [index, method] of (['CASH', 'ONLINE_MOCK'] as const).entries()) {
      const secondaryUnit = method === 'CASH' ? otherUnit : companyUnit;
      const suffix = 10 + index * 3;
      const dates = { rentalStart: `2031-02-${suffix}T10:00:00Z`, rentalEnd: `2031-02-${suffix + 2}T10:00:00Z` };
      const addressPath = '/api/v1/account/addresses';
      const { body: { data: savedAddress } } = await api().post(addressPath).auth(customer.accessToken, bearer)
        .send({ city: 'Quote Test City', area: 'Quote Test Area', street: 'Quoted Street' }).expect(201);
      for (const selectedUnit of [unitId, secondaryUnit]) {
        const { body: { data: selected } } = await api().post(cart + '/items').auth(customer.accessToken, bearer)
          .send({ ...dates, unitId: selectedUnit }).expect(201);
        const selectedItem = selected.items.find((candidate: { unit: { id: string } }) => candidate.unit.id === selectedUnit);
        await api().patch(itemPath(selectedItem.id)).auth(customer.accessToken, bearer)
          .send({ deliveryAddressId: savedAddress.id }).expect(200);
      }
      const { body: { data: candidate } } = await createQuote();
      const { body: { data: competing } } = await createQuote();
      const cartBeforeDeletion = await api().get(cart).auth(customer.accessToken, bearer).expect(200);
      await api().patch(itemPath(cartBeforeDeletion.body.data.items[0].id)).auth(customer.accessToken, bearer)
        .send({ rentalEnd: `2031-02-${suffix + 3}T10:00:00Z` }).expect(200);
      await api().patch(addressPath + '/' + savedAddress.id).auth(customer.accessToken, bearer)
        .send({ street: 'Edited Street' }).expect(200);
      await api().delete(addressPath + '/' + savedAddress.id).auth(customer.accessToken, bearer).expect(200);
      await emptyCart();
      await api().get(quotes + '/' + candidate.id).auth(customer.accessToken, bearer).expect(200)
        .expect(({ body }) => expect(body.data).toEqual(candidate));
      await confirm(candidate.id, method, 'checkout-foreign', outsider.accessToken).expect(404);
      await confirm(candidate.id, method, 'checkout-admin', admin.accessToken).expect(403);
      await api().post(quotes + '/' + candidate.id + '/confirm').expect(401);
      await confirm('invalid', method, 'checkout-invalid').expect(400);
      await api().post(quotes + '/' + candidate.id + '/confirm').auth(customer.accessToken, bearer)
        .set('Idempotency-Key', 'checkout-invalid-method').send({ paymentMethod: 'BANK_TRANSFER' }).expect(400);
      await api().post(quotes + '/' + candidate.id + '/confirm').auth(customer.accessToken, bearer)
        .send({ paymentMethod: method }).expect(400);
      if (index === 0) {
        await dataSource.query(`ALTER TABLE payments ADD CONSTRAINT checkout_injected_failure
          CHECK (user_id <> '${customer.id}'::uuid)`);
        try {
          await confirm(candidate.id, method, 'checkout-rollback').expect(500);
          expect(await dataSource.query('SELECT id FROM orders WHERE quote_id = $1', [candidate.id])).toEqual([]);
          expect(await dataSource.query('SELECT id FROM unit_blocks WHERE unit_id = $1', [unitId])).toEqual([]);
          expect(await dataSource.query('SELECT status FROM checkout_quotes WHERE id = $1', [candidate.id]))
            .toEqual([{ status: 'PENDING' }]);
        } finally {
          await dataSource.query('ALTER TABLE payments DROP CONSTRAINT checkout_injected_failure');
        }
      }
      await dataSource.query('UPDATE units SET rental_price = 300 WHERE id = ANY($1::uuid[])', [[unitId, secondaryUnit]]);
      await dataSource.query('UPDATE insurance_policies SET insurance_amount = 90 WHERE variant_id = $1', [variantId]);
      const key = 'checkout-connected-' + method;
      const attempts = await Promise.all([
        confirm(candidate.id, method, key), confirm(candidate.id, method, key),
        confirm(competing.id, method, key + '-competing'),
      ]);
      const wins = attempts.filter(({ status }) => status === 201);
      expect(attempts.map(({ status }) => status).sort()).toEqual(
        attempts[2].status === 201 ? [201, 409, 409] : [201, 201, 409],
      );
      const order = wins[0].body.data;
      await dataSource.query('UPDATE units SET rental_price = 100 WHERE id = ANY($1::uuid[])', [[unitId, secondaryUnit]]);
      await dataSource.query('UPDATE insurance_policies SET insurance_amount = 25 WHERE variant_id = $1', [variantId]);
      expect(wins.every(({ body }) => body.data.orderId === order.orderId)).toBe(true);
      await confirm(order.quoteId, method, attempts[2].status === 201 ? key + '-competing' : key).expect(201)
        .expect(({ body }) => expect(body.data).toEqual(order));
      await confirm(order.quoteId, method === 'CASH' ? 'ONLINE_MOCK' : 'CASH',
        attempts[2].status === 201 ? key + '-competing' : key).expect(409);
      await confirm(order.quoteId, method, key + '-after-consumed').expect(409);
      const adminAction = (action: string) => api().patch('/api/v1/admin/orders/' + order.orderId + '/' + action)
        .auth(admin.accessToken, bearer);
      const employeeAction = (action: string) => api().patch('/api/v1/delivery/orders/' + order.orderId + '/' + action)
        .auth(clerk.accessToken, bearer);
      const detail = '/api/v1/orders/' + order.orderId;
      await api().get(detail).auth(outsider.accessToken, bearer).expect(404);
      const booked = await dataSource.query<Array<{ itemId: string; unitId: string; taskId: string }>>(
        `SELECT i.id AS "itemId", i.unit_id AS "unitId", t.id AS "taskId" FROM order_lines l
         JOIN order_items i ON i.order_line_id = l.id JOIN order_tasks t ON t.order_item_id = i.id
         JOIN unit_blocks b ON b.order_item_id = i.id WHERE l.order_id = $1 AND t.task_type = 'RETURN_PICKUP'`,
        [order.orderId],
      );
      expect(booked).toHaveLength(2);
      expect(await dataSource.query(
        'SELECT count(*)::int AS count FROM order_tasks WHERE order_item_id = ANY($1::uuid[])',
        [booked.map(({ itemId }) => itemId)],
      )).toEqual([{ count: 4 }]);
      expect(order.payment).toMatchObject({ status: method === 'CASH' ? 'PENDING' : 'PAID', amount: candidate.totalAmount, method });
      expect(await dataSource.query(`SELECT entry_type, amount FROM ledger_entries WHERE payment_id = $1`, [order.payment.id]))
        .toEqual(method === 'CASH' ? [] : [{ entry_type: 'CHECKOUT_PAYMENT_COLLECTED', amount: candidate.totalAmount }]);
      await adminAction('delivery-assignment').send({ employeeId: employee.id }).expect(200);
      await employeeAction('dispatch').send({ companyLocationId }).expect(409);
      for (const row of booked) {
        await api().post(detail + '/items/' + row.itemId + '/condition-inspections').auth(clerk.accessToken, bearer)
          .send({ stage: 'PRE_DELIVERY', conditionGrade: 'GOOD' }).expect(201);
      }
      await employeeAction('dispatch').send({ companyLocationId }).expect(200);
      if (method === 'ONLINE_MOCK') {
        await api().post('/api/v1/payments/' + order.payment.id + '/online-mock/confirm')
          .auth(customer.accessToken, bearer).set('Idempotency-Key', 'checkout-connect-payment').expect(200);
      } else {
        await employeeAction('handover').send({}).expect(409);
      }
      await employeeAction('handover').send(method === 'CASH'
        ? { cashPaymentReceived: true, amount: order.payment.amount, currency: 'SYP' } : {}).expect(200);
      await adminAction('return-assignment').send({ employeeId: employee.id }).expect(200);
      await adminAction('returned').expect(404);
      const readStatus = (status: string) => api().get(detail).auth(customer.accessToken, bearer).expect(200)
        .expect(({ body }) => expect(body.data.status).toBe(status));
      for (const [itemIndex, row] of booked.entries()) {
        await readStatus('RECEIVED');
        const task = '/api/v1/delivery/tasks/' + row.taskId;
        await api().get(task).auth(clerk.accessToken, bearer).expect(200).expect(({ body }) =>
          expect(body.data.deliveryAddressSnapshot).toMatchObject({ street: 'Quoted Street' }),
        );
        const unit = { unitId: row.unitId, companyLocationId };
        const insuranceDecision = itemIndex ? 'NOT_GOOD' : 'GOOD';
        const pickup = () => api().patch(task + '/return-pickup').auth(clerk.accessToken, bearer).send({
          ...unit, outcome: 'PICKED_UP', inspection: { conditionGrade: 'GOOD', insuranceDecision },
        });
        if (itemIndex === 0) {
          await api().patch(task + '/return-pickup').auth(clerk.accessToken, bearer)
            .send({ ...unit, outcome: 'PICKED_UP' }).expect(400);
          await pickup().expect(200);
          await readStatus('RECEIVED');
        } else {
          await expect(dataSource.query("UPDATE orders SET status = 'CLOSED' WHERE id = $1", [order.orderId]))
            .rejects.toThrow('ORDER_AUTOMATIC_LIFECYCLE');
          await dataSource.query(`ALTER TABLE order_status_history ADD CONSTRAINT pickup_history_failure
            CHECK (order_id <> '${order.orderId}'::uuid OR to_status <> 'RETURNED')`);
          try {
            await pickup().expect(500);
            await readStatus('RECEIVED');
            expect(await dataSource.query("SELECT id FROM condition_reports WHERE stage = 'RETURN' AND order_item_id = $1",
              [row.itemId])).toEqual([]);
          } finally {
            await dataSource.query('ALTER TABLE order_status_history DROP CONSTRAINT pickup_history_failure');
          }
          await dataSource.query(`ALTER TABLE payouts ADD CONSTRAINT supplier_payout_insert_failure
            CHECK (order_id <> '${order.orderId}'::uuid) NOT VALID`);
          try {
            await pickup().expect(500);
            await readStatus('RECEIVED');
            expect(await dataSource.query('SELECT id FROM payouts WHERE order_id = $1', [order.orderId])).toEqual([]);
          } finally {
            await dataSource.query('ALTER TABLE payouts DROP CONSTRAINT supplier_payout_insert_failure');
          }
          const attempts = await Promise.all([pickup(), pickup()]);
          expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
        }
      }
      await readStatus('QUALITY_CHECKED');
      expect(await dataSource.query("SELECT count(*)::int AS count FROM return_unit_events WHERE order_id = $1 AND event_type = 'EMPLOYEE_RECEIVED'",
        [order.orderId])).toEqual([{ count: 0 }]);
      expect(await dataSource.query(`SELECT to_status, changed_by FROM order_status_history
        WHERE order_id = $1 AND from_status <> to_status AND to_status IN ('RETURNED', 'QUALITY_CHECKED') ORDER BY created_at`,
      [order.orderId])).toEqual([{ to_status: 'RETURNED', changed_by: clerk.id }, { to_status: 'QUALITY_CHECKED', changed_by: clerk.id }]);
      await expect(dataSource.query("UPDATE orders SET status = 'CLOSED' WHERE id = $1", [order.orderId]))
        .rejects.toThrow('ORDER_AUTOMATIC_LIFECYCLE');
      const obligations = () => dataSource.query<Array<{ id: string; owner_user_id: string; amount: string; payout_method: string | null; status: string }>>(
        'SELECT id, owner_user_id, amount, payout_method, status FROM payouts WHERE order_id = $1 ORDER BY owner_user_id', [order.orderId],
      );
      const pendingObligations = await obligations();
      const suppliers = method === 'CASH' ? [outsider.id, admin.id].sort() : [outsider.id];
      expect(pendingObligations).toEqual(suppliers.map((owner_user_id) =>
        ({ id: expect.any(String), owner_user_id, amount: '170.00', payout_method: null, status: 'PENDING' })));
      expect(await dataSource.query(`
        SELECT p.owner_user_id, i.owner_user_id AS item_owner, i.rental_price, i.platform_commission, pi.amount
        FROM payouts p JOIN payout_items pi ON pi.payout_id = p.id JOIN order_items i ON i.id = pi.order_item_id
        WHERE p.order_id = $1 ORDER BY p.owner_user_id
      `, [order.orderId])).toEqual(suppliers.map((owner_user_id) =>
        ({ owner_user_id, item_owner: owner_user_id, rental_price: '200.00', platform_commission: '30.00', amount: '170.00' })));
      await Promise.all([1, 2].map(() => dataSource.query('SELECT advance_customer_order($1)', [order.orderId])));
      expect(await obligations()).toEqual(pendingObligations);
      for (const [itemIndex, row] of booked.entries()) {
        await readStatus('QUALITY_CHECKED');
        const [{ id: inspectionId }] = await dataSource.query<Array<{ id: string }>>(
          "SELECT id FROM condition_reports WHERE stage = 'RETURN' AND order_item_id = $1", [row.itemId],
        );
        const settle = () => api().post(detail + '/items/' + row.itemId + '/insurance/settle').auth(clerk.accessToken, bearer)
          .set('Idempotency-Key', 'checkout-settlement-' + row.itemId)
          .send({ conditionReportId: inspectionId, ...(!itemIndex && method === 'CASH' ? { cashReceivedConfirmed: true } : {}) });
        if (itemIndex === 1) {
          if (method === 'CASH') {
            await dataSource.query(`ALTER TABLE order_status_history ADD CONSTRAINT closure_history_failure
              CHECK (order_id <> '${order.orderId}'::uuid OR to_status <> 'CLOSED')`);
            try {
              await settle().expect(500);
              await readStatus('QUALITY_CHECKED');
              expect(await dataSource.query('SELECT id FROM insurance_settlements WHERE order_item_id = $1',
                [row.itemId])).toEqual([]);
              expect(await dataSource.query('SELECT id FROM ledger_entries WHERE order_item_id = $1', [row.itemId])).toEqual([]);
            } finally {
              await dataSource.query('ALTER TABLE order_status_history DROP CONSTRAINT closure_history_failure');
            }
          }
          const [first, replay] = await Promise.all([settle().expect(200), settle().expect(200)]);
          expect(first.body).toEqual(replay.body);
          expect(first.body.data).toMatchObject({ amount: '25.00', decision: 'NOT_GOOD', refundMethod: null });
        } else {
          await settle().expect(200).expect(({ body }) => expect(body.data)
            .toMatchObject({ amount: '25.00', decision: 'GOOD', refundMethod: method }));
        }
      }
      await readStatus('CLOSED');
      expect(await obligations()).toEqual(pendingObligations);
      expect(await dataSource.query(`SELECT entry_type, amount FROM ledger_entries WHERE order_id = $1 ORDER BY entry_type`,
        [order.orderId])).toEqual([{ entry_type: 'INSURANCE_REFUNDED', amount: '25.00' },
        { entry_type: 'INSURANCE_RETAINED', amount: '25.00' }, { entry_type: 'CHECKOUT_PAYMENT_COLLECTED', amount: order.payment.amount }]);
      for (const row of booked) {
        await api().patch('/api/v1/delivery/tasks/' + row.taskId + '/company-arrival').auth(clerk.accessToken, bearer)
          .send({ unitId: row.unitId, companyLocationId }).expect(200);
      }
      await api().get(detail).auth(customer.accessToken, bearer).expect(200).expect(({ body }) => {
        expect(body.data).toMatchObject({
          status: 'CLOSED', totalAmount: candidate.totalAmount, payment: { status: 'PAID' }, technicianVisit: null,
        });
        expect(body.data.lines).toHaveLength(2);
        expect(body.data.history.filter((event: { fromStatus: string | null; toStatus: string }) =>
          event.fromStatus !== event.toStatus).map((event: { toStatus: string }) => event.toStatus))
          .toEqual(['PENDING', 'ASSIGNED', 'SENT', 'RECEIVED', 'RETURNED', 'QUALITY_CHECKED', 'CLOSED']);
        for (const line of body.data.lines) {
          expect(line.deliveryAddressSnapshot).toMatchObject({ street: 'Quoted Street' });
          expect(line.rentalStart).toBe(new Date(dates.rentalStart).toISOString());
        }
      });
      const ownerObligation = pendingObligations.find(({ owner_user_id }) => owner_user_id === outsider.id)!;
      await api().get('/api/v1/owner/earnings').auth(outsider.accessToken, bearer).expect(200)
        .expect(({ body }) => expect(body.data.payouts).toEqual(expect.arrayContaining([
          expect.objectContaining({ id: ownerObligation.id, status: 'PENDING', payoutMethod: null, amount: '170.00' }),
        ])));
      for (const obligation of pendingObligations) {
        const payoutPath = '/api/v1/admin/payouts/' + obligation.id;
        await api().patch(payoutPath + '/approve').auth(admin.accessToken, bearer).expect(200)
          .expect(({ body }) => expect(body.data).toMatchObject({ payoutMethod: null, status: 'APPROVED' }));
        const supplierMethod = obligation.id === ownerObligation.id ? method : 'ONLINE_MOCK';
        await api().post(payoutPath + '/confirm').auth(admin.accessToken, bearer)
          .set('Idempotency-Key', 'connected-supplier-' + obligation.id)
          .send({ method: supplierMethod, ...(supplierMethod === 'CASH' ? { cashReceivedConfirmed: true } : {}) }).expect(200)
          .expect(({ body }) => expect(body.data).toMatchObject({ method: supplierMethod, status: 'PAID', amount: '170.00' }));
        expect(await dataSource.query(`
          SELECT payment_id, amount FROM ledger_entries WHERE payout_id = $1 AND entry_type = 'OWNER_PAYOUT_PAID'
        `, [obligation.id])).toEqual([{ payment_id: order.payment.id, amount: '170.00' }]);
      }
      await readStatus('CLOSED');
    }
    const [{ fee }] = await dataSource.query<Array<{ fee: string }>>(
      `INSERT INTO technician_fee_settings (fee) VALUES (3100)
       ON CONFLICT (is_active) WHERE is_active DO UPDATE SET fee = technician_fee_settings.fee RETURNING fee`,
    );
    const techAddress = (await api().post('/api/v1/account/addresses').auth(customer.accessToken, bearer)
      .send({ city: 'Quote Test City', area: 'Quote Test Area' }).expect(201)).body.data.id;
    const techDates = { rentalStart: '2031-02-20T10:00:00Z', rentalEnd: '2031-02-21T10:00:00Z' };
    const techCart = await api().post(cart + '/items').auth(customer.accessToken, bearer)
      .send({ ...techDates, unitId }).expect(201);
    await api().patch(itemPath(techCart.body.data.items[0].id)).auth(customer.accessToken, bearer)
      .send({ deliveryAddressId: techAddress }).expect(200);
    await api().patch(cart).auth(customer.accessToken, bearer).send({
      technicianRequested: true, technicianStart: techDates.rentalStart, technicianEnd: techDates.rentalEnd,
      technicianId: customer.id,
    }).expect(400);
    await api().patch(cart).auth(customer.accessToken, bearer).send({
      technicianRequested: true, technicianStart: techDates.rentalEnd, technicianEnd: techDates.rentalStart,
    }).expect(400);
    await api().patch(cart).auth(customer.accessToken, bearer).send({
      technicianRequested: true, technicianStart: techDates.rentalStart, technicianEnd: techDates.rentalEnd,
    }).expect(200);
    const techQuote = (await createQuote()).body.data;
    await api().patch(cart).auth(customer.accessToken, bearer).send({ technicianRequested: false }).expect(200);
    await dataSource.query('UPDATE technician_fee_settings SET fee = fee + 22 WHERE is_active');
    try {
      await api().get(quotes + '/' + techQuote.id).auth(customer.accessToken, bearer).expect(200)
        .expect(({ body }) => expect(body.data.technician).toEqual(techQuote.technician));
    } finally {
      await dataSource.query('UPDATE technician_fee_settings SET fee = $1 WHERE is_active', [fee]);
    }
    await dataSource.query('ALTER TABLE payments ADD CONSTRAINT checkout_technician_failure CHECK (false) NOT VALID');
    try {
      await confirm(techQuote.id, 'CASH', 'checkout-technician').expect(500);
      expect(await dataSource.query(
        'SELECT id FROM orders WHERE quote_id = $1', [techQuote.id],
      )).toEqual([]);
      expect(await dataSource.query(
        'SELECT id FROM technician_reservations WHERE starts_at = $1 AND ends_at = $2',
        [techDates.rentalStart, techDates.rentalEnd],
      )).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE payments DROP CONSTRAINT checkout_technician_failure');
    }
    const techOrder = (await confirm(techQuote.id, 'CASH', 'checkout-technician').expect(201)).body.data;
    await confirm(techQuote.id, 'CASH', 'checkout-technician').expect(201).expect(({ body }) => {
      expect(body.data).toEqual(techOrder);
    });
    expect(await dataSource.query('SELECT fee, status FROM technician_reservations WHERE order_id = $1', [techOrder.orderId]))
      .toEqual([{ fee, status: 'PENDING' }]);
    expect(techQuote.technician).toMatchObject({ requested: true, fee });
    expect(techOrder.payment.amount).toBe(techQuote.totalAmount);
    expect(await dataSource.query(
      `SELECT i.platform_commission, i.owner_amount FROM order_items i
       JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $1`, [techOrder.orderId],
    )).toEqual([{ platform_commission: '15.00', owner_amount: '85.00' }]);
    const techDetail = '/api/v1/orders/' + techOrder.orderId;
    await api().get(techDetail).auth(customer.accessToken, bearer).expect(200).expect(({ body }) => {
      expect(body.data.technicianVisit).toEqual({
        startsAt: new Date(techDates.rentalStart).toISOString(),
        endsAt: new Date(techDates.rentalEnd).toISOString(),
        status: 'PENDING',
        assignedAt: null,
      });
      expect(body.data.technicianFee).toBe(fee);
    });
    await api().get(techDetail).auth(outsider.accessToken, bearer).expect(404);
  }, 30000);

  it('lists and reads only owned orders, preserving timestamp precision and status history', async () => {
    const customer = await actor(96);
    const outsider = await actor(97);
    const admin = await actor(98, 'ADMIN');
    await dataSource.query("DELETE FROM user_roles WHERE user_id = $1 AND role_id IN (SELECT id FROM roles WHERE name = 'CLIENT')", [admin.id]);
    const [{ id: zone }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO delivery_zones (name, city, delivery_fee) VALUES ('Phase 6 Zone', 'Phase 6 City', 25000) RETURNING id",
    );
    await dataSource.query(
      "INSERT INTO delivery_zone_areas (delivery_zone_id, city, area) VALUES ($1, 'Phase 6 City', 'Phase 6 Area')", [zone],
    );
    const seedOrder = async (userId: string, number: string, createdAt: string) => {
      const [{ id }] = await dataSource.query<Array<{ id: string }>>(
        `WITH address AS (
           INSERT INTO addresses (user_id, city, area) VALUES ($1, 'Phase 6 City', 'Phase 6 Area') RETURNING id
         ), booking AS (
           INSERT INTO orders (user_id, order_number, delivery_zone_id, rental_total, insurance_total,
             delivery_fee, total_amount, created_at)
           VALUES ($1, $2, $4, 100, 25, 25000, 25125, $3::timestamptz) RETURNING id
         ), line AS (
           INSERT INTO order_lines (order_id, package_type, rental_start, rental_end, delivery_address_id)
           SELECT booking.id, 'CUSTOM', now(), now() + interval '1 day', address.id FROM booking CROSS JOIN address
         ) SELECT id FROM booking`,
        [userId, number, createdAt, zone],
      );
      return id;
    };
    const first = await seedOrder(customer.id, 'PHASE6-A', '2026-01-01T10:00:00.123900Z');
    const second = await seedOrder(customer.id, 'PHASE6-B', '2026-01-01T10:00:00.123100Z');
    await seedOrder(outsider.id, 'PHASE6-OTHER', '2026-01-02T10:00:00Z');
    await dataSource.query(
      `INSERT INTO order_status_history (order_id, to_status, changed_by, reason)
       VALUES ($1, 'PENDING', $2, 'Internal fixture')`, [first, customer.id],
    );
    const [{ id: payment }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO payments (order_id, user_id, amount, currency, payment_method)
       SELECT id, user_id, total_amount, currency, 'ONLINE_MOCK' FROM orders WHERE id = $1 RETURNING id`, [first],
    );
    const path = '/api/v1/orders';
    const swagger = createWorkingSwagger(app);
    expect(swagger.paths[path]?.get?.responses['200']).toBeDefined();
    expect(swagger.paths[path + '/{orderId}']?.get?.responses['404']).toBeDefined();
    expect(swagger.paths['/api/v1/payments/{paymentId}/online-mock/confirm']?.post?.parameters)
      .toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Idempotency-Key', required: true })]));
    const firstPage = await api().get(path).auth(customer.accessToken, { type: 'bearer' })
      .query({ limit: 1, status: 'PENDING' }).expect(200);
    expect(firstPage.body.data.items.map((row: { id: string }) => row.id)).toEqual([first]);
    const next = await api().get(path).auth(customer.accessToken, { type: 'bearer' })
      .query({ limit: 1, status: 'PENDING', cursor: firstPage.body.data.nextCursor }).expect(200);
    expect(next.body.data).toMatchObject({ items: [{ id: second }], nextCursor: null });
    await api().get(path).auth(outsider.accessToken, { type: 'bearer' })
      .query({ cursor: firstPage.body.data.nextCursor }).expect(400);
    await api().get(path).auth(customer.accessToken, { type: 'bearer' }).query({ cursor: 'bad' }).expect(400);
    await api().get(path).auth(customer.accessToken, { type: 'bearer' }).query({ limit: 101 }).expect(400);
    await api().get(path).auth(customer.accessToken, { type: 'bearer' }).query({ status: 'IN_RENTAL' }).expect(200)
      .expect(({ body }) => expect(body.data).toEqual({ items: [], nextCursor: null }));
    await api().get(path).auth(admin.accessToken, { type: 'bearer' }).expect(403);
    await api().get(path).expect(401);
    await api().get(path + '/bad').auth(customer.accessToken, { type: 'bearer' }).expect(400);
    const unowned = await api().get(path + '/' + first).auth(outsider.accessToken, { type: 'bearer' }).expect(404);
    const unknown = await api().get(path + '/00000000-0000-4000-8000-000000000001')
      .auth(customer.accessToken, { type: 'bearer' }).expect(404);
    expect(unknown.body.error.code).toBe(unowned.body.error.code);
    const detail = await api().get(path + '/' + first).auth(customer.accessToken, { type: 'bearer' }).expect(200);
    expect(detail.body.data).toMatchObject({
      id: first, rentalTotal: '100.00', insuranceTotal: '25.00',
      history: [{ fromStatus: null, toStatus: 'PENDING' }], payment: { id: payment, status: 'PENDING' },
    });
    expect(detail.body.data.history[0]).not.toHaveProperty('changedBy');
    expect(detail.body.data.history[0]).not.toHaveProperty('reason');
    await expect(dataSource.query('DELETE FROM order_status_history WHERE order_id = $1', [first]))
      .rejects.toThrow('append-only');

    const confirm = (token: string, key: string, paymentId = payment) => api()
      .post('/api/v1/payments/' + paymentId + '/online-mock/confirm')
      .auth(token, { type: 'bearer' }).set('Idempotency-Key', key);
    await confirm(outsider.accessToken, 'phase6-replay').expect(404);
    const [paid, replay] = await Promise.all([
      confirm(customer.accessToken, 'phase6-replay').expect(200),
      confirm(customer.accessToken, 'phase6-replay').expect(200),
    ]);
    expect(replay.body).toEqual(paid.body);
    expect(paid.body.data.status).toBe('PAID');
    const repeat = await confirm(customer.accessToken, 'phase6-another-key').expect(200);
    expect(repeat.body).toEqual(paid.body);
    const [{ id: cash }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO payments (order_id, user_id, amount, currency, payment_method)
       SELECT id, user_id, total_amount, currency, 'CASH' FROM orders WHERE id = $1 RETURNING id`, [second],
    );
    await confirm(customer.accessToken, 'phase6-replay', cash).expect(409);
    await confirm(customer.accessToken, 'phase6-invalid-method', cash).expect(422);
    expect(await dataSource.query('SELECT status FROM payments WHERE id = $1', [cash])).toEqual([{ status: 'PENDING' }]);
    const ledger = await dataSource.query<Array<{ id: string; amount: string; entry_type: string }>>(
      'SELECT id, amount, entry_type FROM ledger_entries WHERE payment_id = $1', [payment],
    );
    expect(ledger).toEqual([{ id: expect.any(String), amount: paid.body.data.amount, entry_type: 'CHECKOUT_PAYMENT_COLLECTED' }]);
    await expect(dataSource.query('UPDATE ledger_entries SET amount = 0 WHERE id = $1', [ledger[0].id]))
      .rejects.toThrow('append-only');
    await expect(dataSource.query('DELETE FROM ledger_entries WHERE id = $1', [ledger[0].id]))
      .rejects.toThrow('append-only');
    await api().get(path + '/' + first).auth(customer.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'PENDING', payment: { status: 'PAID' } }));
  });

  it('tests all 21 baseline Phase 6 and 7 operations over HTTP for authentication, permissions and path validation', async () => {
    const customer = await actor(10);
    const admin = await actor(11, 'ADMIN');
    const worker = await actor(14);
    const bearer = { type: 'bearer' as const };
    await api().post('/api/v1/admin/employees').auth(admin.accessToken, bearer)
      .send({ userId: worker.id, employeeCode: 'HTTP-COVERAGE', jobTitle: 'DELIVERY' }).expect(201);
    await dataSource.query(
      "DELETE FROM user_roles WHERE user_id = $1 AND role_id = (SELECT id FROM roles WHERE name = 'CLIENT')",
      [admin.id],
    );
    const operations = createWorkingSwagger(app).paths;
    const validUuid = '00000000-0000-4000-8000-000000000001';
    const unit = { unitId: validUuid, companyLocationId: validUuid };
    const validBodies: Record<string, object> = {
      'post /admin/delivery-zones/{zoneId}/areas': { city: 'Test city', area: 'Test area' },
      'patch /admin/orders/{orderId}/delivery-assignment': { employeeId: validUuid },
      'patch /admin/orders/{orderId}/return-assignment': { employeeId: validUuid },
      'patch /delivery/orders/{orderId}/dispatch': { companyLocationId: validUuid },
      'patch /delivery/orders/{orderId}/handover': {},
      'patch /delivery/tasks/{taskId}/return-pickup': { ...unit, outcome: 'MISSING' },
      'patch /delivery/tasks/{taskId}/company-arrival': unit,
      'post /orders/{orderId}/items/{orderItemId}/condition-inspections': {
        stage: 'PRE_DELIVERY', conditionGrade: 'GOOD',
      },
      'post /orders/{orderId}/items/{orderItemId}/insurance/settle': { conditionReportId: validUuid },
    };
    const permissionRoutes: { method: 'get' | 'patch' | 'post'; url: string }[] = [];
    for (const operation of phaseApiOperations) {
      const [method, path] = operation.split(' ') as ['get' | 'post' | 'patch' | 'delete', string];
      const route = '/api/v1' + path;
      const url = route.replace(/\{[^}]+\}/g, validUuid);
      const clientRoute = /^(\/orders$|\/orders\/\{orderId\}$|\/owner\/|\/payments\/)/.test(path);
      const employeeRoute = path.startsWith('/delivery/') || path.includes('/condition-inspections')
        || path.endsWith('/insurance/settle');
      const authorizedActor = clientRoute ? customer : employeeRoute ? worker : admin;
      expect(operations[route]?.[method]).toBeDefined();
      await api()[method](url).expect(401);
      await api()[method](url).set('Authorization', 'Bearer invalid-token').expect(401);
      await api()[method](url).auth((clientRoute ? admin : customer).accessToken, bearer).expect(403);
      for (const [parameter] of route.matchAll(/\{[^}]+\}/g)) {
        const invalidUrl = route.replace(parameter, 'invalid-uuid').replace(/\{[^}]+\}/g, validUuid);
        const invalid = api()[method](invalidUrl).auth(authorizedActor.accessToken, bearer)
          .set('Idempotency-Key', 'invalid-path-coverage');
        if (validBodies[operation]) invalid.send(validBodies[operation]);
        await invalid.expect(400).expect(({ body }) =>
          expect(body.error.message).toMatch(/uuid is expected/i),
        );
      }
      if (employeeRoute && method !== 'delete') permissionRoutes.push({ method, url });
    }

    const [grants] = await dataSource.query<[Array<{ role_id: string; permission_id: string }>, number]>(
      `DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE name = 'EMPLOYEE')
       RETURNING role_id, permission_id`,
    );
    try {
      expect(grants.length).toBeGreaterThan(0);
      for (const { method, url } of permissionRoutes) {
        await api()[method](url).auth(worker.accessToken, bearer).expect(403);
      }
    } finally {
      await dataSource.query(
        'INSERT INTO role_permissions SELECT role_id, permission_id FROM jsonb_to_recordset($1::jsonb) AS grant_(role_id uuid, permission_id uuid)',
        [JSON.stringify(grants)],
      );
    }
  });

  it('tests Phase 6 and 7 supporting earnings and zone routes with PostgreSQL readback', async () => {
    const customer = await actor(12);
    const admin = await actor(13, 'ADMIN');
    const zonePath = '/api/v1/admin/delivery-zones';
    const adminAuth = { type: 'bearer' as const };
    const zones = await api().get(zonePath).auth(admin.accessToken, adminAuth).expect(200);
    const databaseZones = await dataSource.query<Array<{ id: string; name: string }>>(
      "SELECT id, name FROM delivery_zones WHERE name IN ('Damascus', 'Rural Damascus') ORDER BY name",
    );
    expect(zones.body.data.map(({ id, name }: { id: string; name: string }) => ({ id, name }))).toEqual(databaseZones);
    expect(databaseZones).toHaveLength(2);
    const addPath = zonePath + '/' + databaseZones[0].id + '/areas';
    const input = { city: 'Coverage test', area: 'Runtime audit' };
    await api().post(addPath).auth(admin.accessToken, adminAuth).send({ city: input.city }).expect(400);
    await api().post(addPath).auth(admin.accessToken, adminAuth).send({ ...input, status: 'ACTIVE' }).expect(400);
    await api().post(zonePath + '/invalid/areas').auth(admin.accessToken, adminAuth).send(input).expect(400);
    const added = await api().post(addPath).auth(admin.accessToken, adminAuth).send(input).expect(201);
    const areaId = added.body.data.id as string;
    const readArea = () => dataSource.query(
      'SELECT city, area, delivery_zone_id FROM delivery_zone_areas WHERE id = $1', [areaId],
    );
    expect(await readArea()).toEqual([{ ...input, delivery_zone_id: databaseZones[0].id }]);
    await api().post(addPath).auth(admin.accessToken, adminAuth)
      .send({ city: input.city.toUpperCase(), area: input.area }).expect(409);
    expect(await readArea()).toHaveLength(1);
    await api().delete(zonePath + '/areas/invalid').auth(admin.accessToken, adminAuth).expect(400);
    await api().delete(zonePath + '/areas/' + areaId).auth(admin.accessToken, adminAuth).expect(200)
      .expect(({ body }) => expect(body.data).toEqual({ deleted: true }));
    expect(await readArea()).toEqual([]);
    await api().delete(zonePath + '/areas/' + areaId).auth(admin.accessToken, adminAuth).expect(404);
    await seedDeliveryTasks(customer.id, admin.id, null, 'COVERAGE-EARNINGS-1', 1);
    await seedDeliveryTasks(customer.id, admin.id, null, 'COVERAGE-EARNINGS-2', 1);
    await seedDeliveryTasks(admin.id, customer.id, null, 'COVERAGE-EARNINGS-3', 1);
    const payouts = await dataSource.query<Array<{ id: string; owner_user_id: string }>>(
      `WITH snapshots AS (
         SELECT o.id AS order_id, oi.id AS order_item_id, oi.owner_user_id, oi.owner_amount, o.order_number
         FROM orders o JOIN order_lines ol ON ol.order_id = o.id
         JOIN order_items oi ON oi.order_line_id = ol.id
         WHERE o.order_number LIKE 'COVERAGE-EARNINGS-%'
       ), inserted AS (
         INSERT INTO payouts (owner_user_id, order_id, amount, payout_method, created_at)
         SELECT owner_user_id, order_id, owner_amount,
           (CASE WHEN order_number = 'COVERAGE-EARNINGS-3' THEN 'ONLINE_MOCK' ELSE 'CASH' END)::payout_method,
           date_trunc('milliseconds', now())
         FROM snapshots RETURNING id, owner_user_id, order_id
       ), items AS (
         INSERT INTO payout_items (payout_id, order_item_id, amount)
         SELECT p.id, s.order_item_id, s.owner_amount FROM inserted p JOIN snapshots s USING (order_id)
       )
       SELECT id, owner_user_id FROM inserted ORDER BY id`,
    );
    expect(payouts).toHaveLength(3);
    const ownIds = payouts.filter((payout) => payout.owner_user_id === customer.id).map(({ id }) => id).reverse();
    const earnings = '/api/v1/owner/earnings';
    const readEarnings = (query: Record<string, string | number>) =>
      api().get(earnings).auth(customer.accessToken, adminAuth).query(query).expect(200);
    const { body: { data: first } } = await readEarnings({ pageSize: 1 });
    expect(first).toEqual({
      totals: { pending: '170.00', approved: '0', processing: '0', paid: '0', failed: '0' },
      payouts: [expect.objectContaining({ id: ownIds[0], amount: '85.00', status: 'PENDING' })],
      nextCursor: expect.any(String),
    });
    const { body: { data: second } } = await readEarnings({ pageSize: 1, cursor: first.nextCursor });
    expect(second.payouts).toEqual([expect.objectContaining({ id: ownIds[1], amount: '85.00' })]);
    expect(second.nextCursor).toBeNull();
    expect(await dataSource.query('SELECT id, owner_user_id FROM payouts WHERE id = ANY($1) ORDER BY id',
      [payouts.map(({ id }) => id)])).toEqual(payouts);
    await api().get(earnings).auth(customer.accessToken, adminAuth).query({ pageSize: 101 }).expect(400);
    await api().get(earnings).auth(customer.accessToken, adminAuth).query({ cursor: 'invalid' }).expect(400);
    await api().post('/api/v1/payments/invalid/online-mock/confirm')
      .auth(customer.accessToken, adminAuth).set('Idempotency-Key', 'invalid-id').expect(400);
    await api().patch('/api/v1/admin/payouts/invalid/approve').auth(admin.accessToken, adminAuth).expect(400);
    await api().post('/api/v1/admin/payouts/invalid/confirm')
      .auth(admin.accessToken, adminAuth).set('Idempotency-Key', 'invalid-id').send({ method: 'ONLINE_MOCK' }).expect(400);
    const mockPayout = payouts.find((payout) => payout.owner_user_id === admin.id)!;
    const [{ id: mockCustomerPayment }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO payments (order_id, user_id, amount, payment_method)
      SELECT o.id, o.user_id, o.total_amount, 'ONLINE_MOCK' FROM orders o JOIN payouts p ON p.order_id = o.id
      WHERE p.id = $1 RETURNING payments.id
    `, [mockPayout.id]);
    await api().post('/api/v1/payments/' + mockCustomerPayment + '/online-mock/confirm').auth(customer.accessToken, adminAuth)
      .set('Idempotency-Key', 'supporting-payout-collection').expect(200);
    const finance = '/api/v1/admin/payouts';
    const payoutPath = finance + '/' + mockPayout.id;
    await api().get(finance).auth(customer.accessToken, adminAuth).expect(403);
    await api().get(finance).auth(admin.accessToken, adminAuth).expect(200).expect(({ body }) =>
      expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: mockPayout.id, status: 'PENDING' })])),
    );
    await api().patch(payoutPath + '/approve').auth(admin.accessToken, adminAuth).expect(200)
      .expect(({ body }) => expect(body.data.status).toBe('APPROVED'));
    const confirm = (method: string) => api().post(payoutPath + '/confirm').auth(admin.accessToken, adminAuth)
      .set('Idempotency-Key', 'integration-mock-owner-payout').send({ method });
    const paid = await confirm('ONLINE_MOCK').expect(200);
    expect(paid.body.data).toMatchObject({ status: 'PAID', method: 'ONLINE_MOCK', amount: '85.00',
      paymentReference: expect.stringMatching(/^MOCK-PAYOUT-/) });
    await confirm('ONLINE_MOCK').expect(200).expect(({ body }) => expect(body).toEqual(paid.body));
    await confirm('CASH').expect(409);
    expect(await dataSource.query('SELECT method, payment_reference FROM payout_confirmations WHERE payout_id = $1',
      [mockPayout.id])).toEqual([{ method: 'ONLINE_MOCK', payment_reference: paid.body.data.paymentReference }]);
    expect(await dataSource.query('SELECT entry_type, amount FROM ledger_entries WHERE payout_id = $1',
      [mockPayout.id])).toEqual([{ entry_type: 'OWNER_PAYOUT_PAID', amount: '85.00' }]);
  });

  it('documents the provider identity, nullable enums and delivery assignment success response', () => {
    const doc = createWorkingSwagger(app);
    const inspection = { type: ['string', 'null'], enum: ['GOOD', 'NOT_GOOD', null] };
    const refunded = { type: ['string', 'null'], enum: expect.arrayContaining(['CASH', 'ONLINE_MOCK', null]) };
    const payload = (response: unknown, data: object) => expect(response).toMatchObject({
      content: { 'application/json': { schema: { properties: { data } } } },
    });
    expect(doc.components?.schemas?.AccountProfile).toMatchObject({ properties: { provider: { anyOf: [
      { required: ['userId'], properties: { userId: { type: 'string', format: 'uuid' } } }, { type: 'null' },
    ] } } });
    payload(doc.paths['/api/v1/orders/{orderId}/items/{orderItemId}/condition-inspections'].post?.responses['201'],
      { properties: { insuranceDecision: inspection } });
    payload(doc.paths['/api/v1/orders/{orderId}/condition-inspections'].get?.responses['200'],
      { items: { properties: { insuranceDecision: inspection } } });
    payload(doc.paths['/api/v1/condition-inspections/{inspectionId}'].get?.responses['200'],
      { properties: { insuranceDecision: inspection } });
    payload(doc.paths['/api/v1/orders/{orderId}/items/{orderItemId}/insurance/settle'].post?.responses['200'],
      { properties: { refundMethod: refunded } });
    payload(doc.paths['/api/v1/orders/{orderId}'].get?.responses['200'], { properties: {
      history: { items: { properties: { fromStatus: { type: ['string', 'null'], enum: expect.arrayContaining([null, 'PENDING']) } } } },
      lines: { items: { properties: { items: { items: { properties: { settlement: { properties: { refundMethod: refunded } } } } } } } },
    } });
    payload(doc.paths['/api/v1/admin/orders/{orderId}/delivery-assignment'].patch?.responses['200'], {
      required: ['orderId', 'employeeId', 'taskIds'],
      properties: { orderId: { format: 'uuid' }, employeeId: { format: 'uuid' }, taskIds: { items: { format: 'uuid' } } },
    });
  });

  it('matches all registered API operations with served Swagger, static Swagger and Postman', async () => {
    const runtime = createWorkingSwagger(app);
    const staticDoc = parse(readFileSync('Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml', 'utf8')) as OpenAPIObject;
    const served = await api().get('/docs-json').expect(200);
    await api().get('/docs-yaml').expect(200);
    await api().get('/docs').expect(200);
    expect(JSON.parse(readFileSync('swagger.json', 'utf8'))).toEqual(staticDoc);
    expect(served.body).toEqual(staticDoc);
    expect(JSON.parse(JSON.stringify(runtime))).toEqual(staticDoc);
    const adapter = app.getHttpAdapter().getInstance() as { router: { stack: {
      route?: { path: string; methods: Record<string, boolean> };
    }[] } };
    const registered = adapter.router.stack.flatMap(({ route }) =>
      route?.path?.startsWith('/api/v1/') && !route.path.startsWith('/api/v1/test/')
        ? Object.keys(route.methods).map((method) => method.toUpperCase() + ' ' + route.path.replace(/:(\w+)/g, '{$1}'))
        : []);
    const collection = JSON.parse(readFileSync('tests/fixtures/Kanz-Tools-Auth.postman_collection.json', 'utf8')) as {
      variable: { key: string; value: string }[];
      item: { name: string; item: {
        request: {
          method: string;
          url: string;
          auth: { bearer: { value: string }[] };
          body?: { mode: 'raw'; raw: string } | { mode: 'formdata'; formdata: { key: string; type: string }[] };
        };
      }[] }[];
    };
    const management = (paths: OpenAPIObject['paths']) =>
      Object.entries(paths).filter(([path]) => /\/admin\/(admins|employees)(\/|$)/.test(path));
    const staticPaths = new Map(management(staticDoc.paths));
    expect(staticPaths.size).toBe(4);
    const signatures: string[] = [];
    for (const [path, operations] of management(runtime.paths)) {
      const relative = path;
      for (const method of ['get', 'post', 'patch', 'delete'] as const) {
        const operation = operations[method];
        if (!operation) continue;
        signatures.push(method.toUpperCase() + ' ' + relative);
        const documented = staticPaths.get(relative)?.[method];
        expect(Object.keys(documented?.responses ?? {})).toEqual(Object.keys(operation.responses));
        expect(documented?.parameters).toEqual(operation.parameters);
        expect(documented?.requestBody).toEqual(operation.requestBody);
        expect(documented?.description).toEqual(operation.description);
        expect(operation.security).toEqual([{ bearer: [] }]);
        if (method === 'delete') expect(operation.responses['204']).toEqual({ description: 'Completed successfully' });
      }
    }
    expect(signatures).toHaveLength(10);
    expect(staticDoc.paths['/api/v1/admin/users']).toBeUndefined();
    const schema = runtime.components?.schemas?.CreateEmployeeRequest;
    expect(schema).toMatchObject({ required: ['userId', 'employeeCode'] });
    expect(runtime.components?.schemas?.CreateAdminRequest).toMatchObject({
      properties: { password: { writeOnly: true } },
    });
    const requests = collection.item.filter(({ name }) => name !== 'Negative examples (manual state)').flatMap(({ item }) => item);
    const postmanSignatures = requests.map(({ request }) => {
      const body = request.body;
      if (body?.mode === 'raw') {
        expect(() => JSON.parse(body.raw)).not.toThrow();
      } else if (body) {
        expect(body.mode).toBe('formdata');
        const path = request.url.split('?')[0].replace('{{baseUrl}}', '');
        const operation = runtime.paths[path]?.post;
        const requestBody = operation?.requestBody;
        const multipart = requestBody && 'content' in requestBody ? requestBody.content['multipart/form-data'] : undefined;
        const schema = multipart?.schema;
        const binaryFields = schema && 'properties' in schema ? Object.entries(schema.properties ?? {})
          .filter(([, property]) => 'format' in property && property.format === 'binary')
          .map(([key]) => ({ key, type: 'file' })) : [];
        expect(binaryFields.length).toBeGreaterThan(0);
        expect(body.formdata).toMatchObject(binaryFields);
      }
      const token = request.auth?.bearer?.[0].value;
      if (token) {
        expect(['{{accessToken}}', '{{adminAccessToken}}', '{{superAdminAccessToken}}', '{{employeeAccessToken}}', '{{technicianAccessToken}}']).toContain(token);
        expect(collection.variable.find(({ key }) => key === token.slice(2, -2))?.value).toBe('');
      }
      const path = request.url.split('?')[0].replace('{{baseUrl}}', '')
        .replace(/\{\{(\w+)\}\}/g, (_match, variable: string) => {
          const aliases: Record<string, string> = {
            managedAdminId: 'id', employeeId: 'id', checkoutOrderId: 'orderId',
            legacyEmployeeId: 'employeeId', legacyAdminId: 'adminId', cartItemId: 'itemId',
            publicationRequestId: 'requestId', priceRequestId: 'requestId',
          };
          return '{' + (aliases[variable] ?? variable) + '}';
        });
      return request.method + ' ' + path;
    });
    expect(postmanSignatures.sort()).toEqual([...registered].sort());
    expect(Object.entries(runtime.paths).flatMap(([path, methods]) => Object.keys(methods)
      .map((method) => method.toUpperCase() + ' ' + path)).sort()).toEqual(registered.sort());
  });

  it('pages and filters both collections with literal case-insensitive search', async () => {
    const root = await actor(61, 'SUPER_ADMIN');
    const adminPath = '/api/v1/admin/admins';
    const employeePath = '/api/v1/admin/employees';
    const list = (path: string, query: Record<string, string>) => api().get(path)
      .auth(root.accessToken, { type: 'bearer' }).query(query);
    const createAdmin = (phone: string, fullName: string) => api().post(adminPath)
      .auth(root.accessToken, { type: 'bearer' }).send({ phone, fullName, password }).expect(201);
    const admins = await Promise.all([
      createAdmin(`${phonePrefix}62`, '  Scope%_! Admin One  '),
      createAdmin(`${phonePrefix}63`, 'Scope%_! Admin Two'),
      createAdmin(`${phonePrefix}64`, 'ScopeXYZ Admin'),
    ]);
    expect(admins[0].body.data.fullName).toBe('Scope%_! Admin One');
    const query = { search: 'scope%_!', status: 'ACTIVE', limit: '1' };
    const first = (await list(adminPath, query).expect(200)).body.data;
    const next = (await list(adminPath, { ...query, cursor: first.nextCursor as string }).expect(200)).body.data;
    expect([...first.items, ...next.items].map(({ id }: { id: string }) => id))
      .toEqual(admins.slice(0, 2).map(({ body }) => body.data.id as string).sort());
    expect(next.nextCursor).toBeNull();
    await list(adminPath, { ...query, status: 'SUSPENDED', cursor: first.nextCursor as string }).expect(400);
    await list(adminPath, { cursor: 'broken' }).expect(400);
    await list(adminPath, { limit: '101' }).expect(400);
    await list(adminPath, { limit: '0' }).expect(400);
    await list(adminPath, { search: `${phonePrefix}64` }).expect(200)
      .expect(({ body }) => expect(body.data.items).toHaveLength(1));

    const workers = await Promise.all([actor(65), actor(66), actor(67)]);
    const employeeIds = await Promise.all(workers.map(async (worker, index) => {
      const response = await api().post(employeePath).auth(root.accessToken, { type: 'bearer' })
        .send({ userId: worker.id, employeeCode: `Page_0${index}`, jobTitle: '  SUPPORT ', isActive: index < 2 })
        .expect(201);
      return response.body.data.id as string;
    }));
    const employeeQuery = { search: 'page_', jobTitle: 'support', isActive: 'true', limit: '1' };
    const employeeFirst = (await list(employeePath, employeeQuery).expect(200)).body.data;
    const employeeNext = (await list(employeePath, {
      ...employeeQuery, cursor: employeeFirst.nextCursor as string,
    }).expect(200)).body.data;
    expect([...employeeFirst.items, ...employeeNext.items].map(({ id }: { id: string }) => id))
      .toEqual(employeeIds.slice(0, 2).sort());
    expect(employeeNext.nextCursor).toBeNull();
    await list(employeePath, { search: 'page_', jobTitle: 'support', isActive: 'false' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([expect.objectContaining({ id: employeeIds[2] })]));
    await list(employeePath, { search: 'supp' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual(expect.arrayContaining(
        employeeIds.map((id) => expect.objectContaining({ id })),
      )));
    await list(employeePath, { isActive: 'yes' }).expect(400);
    await list(employeePath, { cursor: first.nextCursor as string }).expect(400);
  });

  it('invalidates pre-suspension access JWTs and refresh families after reactivation', async () => {
    const root = await actor(51, 'SUPER_ADMIN');
    const target = await actor(52, 'ADMIN');
    const unrelated = await actor(53);
    const second = (await login(target.phone).expect(201)).body.data;
    const path = `/api/v1/admin/admins/${target.id}`;
    const patch = (status: string) => api().patch(path).auth(root.accessToken, { type: 'bearer' }).send({ status });
    const legacy = new JwtService().sign({
      sub: target.id, roles: ['CLIENT', 'ADMIN'], permissions: [], employeeId: null,
    }, { secret: process.env.JWT_ACCESS_SECRET!, expiresIn: 900 });
    await me(legacy).expect(200);

    await dataSource.query(`
      CREATE FUNCTION reject_admin_refresh_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Test Admin refresh update failure'; END;
      $$;
      CREATE TRIGGER reject_admin_refresh_update BEFORE UPDATE ON refresh_tokens
      FOR EACH ROW EXECUTE FUNCTION reject_admin_refresh_update()
    `);
    try {
      await patch('SUSPENDED').expect(500);
      expect(await dataSource.query('SELECT status, auth_version FROM users WHERE id = $1', [target.id]))
        .toEqual([{ status: 'ACTIVE', auth_version: 0 }]);
      expect(await dataSource.query('SELECT count(*)::int AS count FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL', [target.id]))
        .toEqual([{ count: 2 }]);
      await me(target.accessToken).expect(200);
    } finally {
      await dataSource.query('DROP TRIGGER reject_admin_refresh_update ON refresh_tokens');
      await dataSource.query('DROP FUNCTION reject_admin_refresh_update()');
    }

    await patch('SUSPENDED').expect(200);
    await me(target.accessToken).expect(401);
    await patch('ACTIVE').expect(200);
    for (const access of [target.accessToken, legacy, second.accessToken as string]) await me(access).expect(401);
    for (const token of [target.refreshToken, second.refreshToken as string]) await rotate(token).expect(401);
    const fresh = (await login(target.phone).expect(201)).body.data;
    await me(fresh.accessToken as string).expect(200);
    await api().delete(path).auth(root.accessToken, { type: 'bearer' }).expect(204);
    await me(fresh.accessToken as string).expect(401);
    await rotate(fresh.refreshToken as string).expect(401);
    await me(unrelated.accessToken).expect(200);
    await rotate(unrelated.refreshToken).expect(201);
  });

  it('rejects duplicate and malformed management writes and rolls back role-link failures', async () => {
    const root = await actor(54, 'SUPER_ADMIN');
    const worker = await actor(55);
    const other = await actor(56);
    const adminPath = '/api/v1/admin/admins';
    const employeePath = '/api/v1/admin/employees';
    const post = (path: string, input: object) => api().post(path).auth(root.accessToken, { type: 'bearer' }).send(input);
    const input = { phone: `${phonePrefix}57`, fullName: 'Transaction Admin', password };
    await post(adminPath, { ...input, fullName: '   ' }).expect(400);
    await post(adminPath, { ...input, roles: ['SUPER_ADMIN'] }).expect(400);
    await post(adminPath, { ...input, phone: worker.phone }).expect(409);
    await post(employeePath, { userId: worker.id, employeeCode: '   ' }).expect(400);
    await post(employeePath, { userId: worker.id, employeeCode: 'LEGACY-CODE', permissions: ['admin.accounts.manage'] }).expect(400);

    await dataSource.query(`
      CREATE FUNCTION reject_management_role() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Test management role failure'; END;
      $$;
      CREATE TRIGGER reject_management_role BEFORE INSERT ON user_roles
      FOR EACH ROW EXECUTE FUNCTION reject_management_role()
    `);
    try {
      await post(adminPath, input).expect(500);
      await post(employeePath, { userId: worker.id, employeeCode: '  KEEP-CASE  ' }).expect(500);
      expect(await dataSource.query('SELECT id FROM users WHERE phone = $1', [input.phone])).toEqual([]);
      expect(await dataSource.query('SELECT id FROM employees WHERE user_id = $1', [worker.id])).toEqual([]);
    } finally {
      await dataSource.query('DROP TRIGGER reject_management_role ON user_roles');
      await dataSource.query('DROP FUNCTION reject_management_role()');
    }
    await post(adminPath, input).expect(201);
    await post(employeePath, { userId: worker.id, employeeCode: '  KEEP-CASE  ' }).expect(201)
      .expect(({ body }) => expect(body.data.employeeCode).toBe('  KEEP-CASE  '));
    await post(employeePath, { userId: other.id, employeeCode: '  KEEP-CASE  ' }).expect(409);
    await post(employeePath, { userId: worker.id, employeeCode: 'ANOTHER' }).expect(409);
  });

  it('hides legacy employee profiles linked to privileged users', async () => {
    const root = await actor(58, 'SUPER_ADMIN');
    const anotherRoot = await actor(59, 'SUPER_ADMIN');
    const admin = await actor(60, 'ADMIN');
    await dataSource.query("INSERT INTO user_roles SELECT $1, id FROM roles WHERE name = 'ADMIN'", [anotherRoot.id]);
    for (const method of ['patch', 'delete'] as const) {
      const response = api()[method](`/api/v1/admin/admins/${anotherRoot.id}`).auth(root.accessToken, { type: 'bearer' });
      await (method === 'patch' ? response.send({ fullName: 'Attempted change' }) : response).expect(404);
    }
    for (const owner of [anotherRoot, admin]) {
      const [{ id }] = await dataSource.query(
        "INSERT INTO employees (user_id, employee_code) VALUES ($1, $2) RETURNING id",
        [owner.id, `HIDDEN-${owner.id}`],
      ) as { id: string }[];
      for (const manager of [root, admin]) {
        await api().get('/api/v1/admin/employees').auth(manager.accessToken, { type: 'bearer' })
          .query({ search: `HIDDEN-${owner.id}` }).expect(200)
          .expect(({ body }) => expect(body.data.items).toEqual([]));
        await api().get(`/api/v1/admin/employees/${id}`).auth(manager.accessToken, { type: 'bearer' }).expect(404);
      }
      expect(await dataSource.query('SELECT user_id FROM employees WHERE id = $1', [id])).toEqual([{ user_id: owner.id }]);
    }
  });

  async function seedDeliveryTasks(ownerId: string, customerId: string, employeeId: string | null,
    orderNumber: string, unitCount: number, technicianId: string | null = null, fee = 0, visitStart?: string) {
    return dataSource.transaction(async (manager) => {
      const rows = await manager.query(`
        WITH category AS (
          INSERT INTO categories (name, slug) VALUES ('Task Fixture', lower($4::text) || '-category') RETURNING id
        ), product AS (
          INSERT INTO products (category_id, name) SELECT id, 'Fixture' FROM category RETURNING id
        ), variant AS (
          INSERT INTO product_variants (product_id, name) SELECT id, 'Fixture' FROM product RETURNING id
        ), unit AS (
          INSERT INTO units (owner_user_id, variant_id, rental_price)
          SELECT $1::uuid, variant.id, 100 FROM variant CROSS JOIN generate_series(1, $5::int)
          RETURNING id, owner_user_id, variant_id
        ), address AS (
          INSERT INTO addresses (user_id, city, area) VALUES ($2, $4, 'Fixture Area') RETURNING id
        ), zone AS (
          INSERT INTO delivery_zones (name, city, delivery_fee) VALUES ($4, $4, 0) RETURNING id
        ), zone_area AS (
          INSERT INTO delivery_zone_areas (delivery_zone_id, city, area)
          SELECT id, $4, 'Fixture Area' FROM zone
        ), order_row AS (
          INSERT INTO orders (order_number, user_id, rental_total, insurance_total, delivery_zone_id, delivery_fee,
            total_amount, technician_requested, technician_fee)
          SELECT $4, $2, 100 * $5::int, CASE WHEN $4 IN ('PHASE7C-UNRELATED', 'PHASE7B-CASH') THEN 25 * $5::int ELSE 0 END, id, 0,
            (CASE WHEN $4 IN ('PHASE7C-UNRELATED', 'PHASE7B-CASH') THEN 125 ELSE 100 END) * $5::int + $7::numeric,
            $6::uuid IS NOT NULL, $7::numeric FROM zone RETURNING id
        ), reservation AS (
          INSERT INTO technician_reservations (order_id, starts_at, ends_at, fee)
          SELECT id, COALESCE($8::timestamptz, now()), COALESCE($8::timestamptz, now()) + interval '1 hour', $7
          FROM order_row WHERE $6 IS NOT NULL
        ), line AS (
          INSERT INTO order_lines (order_id, package_type, rental_start, rental_end, delivery_address_id)
          SELECT order_row.id, 'CUSTOM', now(), now() + interval '1 day', address.id
          FROM order_row CROSS JOIN address RETURNING id, rental_start, rental_end
        ), item AS (
          INSERT INTO order_items (order_line_id, unit_id, owner_user_id, variant_id, rental_start, rental_end,
            rental_price, platform_commission, owner_amount, insurance_amount)
          SELECT line.id, unit.id, unit.owner_user_id, unit.variant_id, line.rental_start, line.rental_end, 100, 15, 85, CASE WHEN $4 IN ('PHASE7C-UNRELATED', 'PHASE7B-CASH') THEN 25 ELSE 0 END
          FROM line CROSS JOIN unit RETURNING id, unit_id, rental_start, rental_end
        ), booking AS (
          INSERT INTO unit_blocks (unit_id, order_item_id, blocked_period)
          SELECT unit_id, id, tstzrange(rental_start, rental_end, '[)') FROM item
        )
        INSERT INTO order_tasks (order_item_id, assigned_employee_id, task_type)
        SELECT item.id, $3, task.task_type FROM item
        CROSS JOIN (VALUES ('DELIVERY_TO_CLIENT'::task_type), ('RETURN_PICKUP'::task_type)) AS task(task_type)
        RETURNING id
      `, [ownerId, customerId, employeeId, orderNumber, unitCount, technicianId, fee, visitStart ?? null]) as { id: string }[];
      return rows;
    });
  }

  it('scopes Phase 7A task reads and serializes Order-level assignment', async () => {
    const [{ database }] = await dataSource.query<Array<{ database: string }>>('SELECT current_database() AS database');
    if (database !== testDatabase || !/^kanz_auth_e2e_[0-9]+_[0-9]+_test$/.test(database)) {
      throw new Error('Phase 7A requires a generated disposable test database');
    }
    const admin = await actor(40, 'ADMIN');
    const worker = await actor(41);
    const alternative = await actor(42);
    const inactive = await actor(43);
    const customer = await actor(44);
    const employees = '/api/v1/admin/employees';
    const add = async (userId: string, employeeCode: string) => (await api().post(employees)
      .auth(admin.accessToken, { type: 'bearer' }).send({ userId, employeeCode, jobTitle: 'DELIVERY' })
      .expect(201)).body.data.id as string;
    const first = await add(worker.id, 'TASK-RACE-A');
    const second = await add(alternative.id, 'TASK-RACE-B');
    const disabled = await add(inactive.id, 'TASK-RACE-C');
    await api().delete(employees + '/' + disabled).auth(admin.accessToken, { type: 'bearer' }).expect(204);
    await seedDeliveryTasks(admin.id, customer.id, null, 'PHASE7A-RACE', 2);
    const unrelated = await seedDeliveryTasks(admin.id, customer.id, second, 'PHASE7A-OTHER', 1);
    const [{ id: orderId }] = await dataSource.query<Array<{ id: string }>>(
      "SELECT id FROM orders WHERE order_number = 'PHASE7A-RACE'",
    );
    const [{ id: otherOrderId }] = await dataSource.query<Array<{ id: string }>>(
      "SELECT id FROM orders WHERE order_number = 'PHASE7A-OTHER'",
    );
    const list = '/api/v1/delivery/tasks';
    const adminList = '/api/v1/admin/delivery/tasks';
    const assignmentPath = (id: string) => '/api/v1/admin/orders/' + id + '/delivery-assignment';
    const assign = (employeeId: string, token = admin.accessToken, id = orderId) =>
      api().patch(assignmentPath(id)).auth(token, { type: 'bearer' }).send({ employeeId });
    await api().get(list).expect(401);
    await api().get(adminList).expect(401);
    await api().patch(assignmentPath(orderId)).send({ employeeId: first }).expect(401);
    await api().get(list).auth(customer.accessToken, { type: 'bearer' }).expect(403);
    await api().get(adminList).auth(worker.accessToken, { type: 'bearer' }).expect(403);
    await api().get(adminList + '/' + unrelated[0].id).auth(admin.accessToken, { type: 'bearer' }).expect(200);
    await api().get(list + '/' + unrelated[0].id).auth(worker.accessToken, { type: 'bearer' }).expect(404);
    await api().get(list).auth(worker.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await assign(first, worker.accessToken).expect(403);
    await assign(second, worker.accessToken).expect(403);
    await assign(disabled).expect(409);
    await assign(first, admin.accessToken, 'bad-id').expect(400);
    await assign(first, admin.accessToken, '00000000-0000-4000-8000-000000000001').expect(404);
    await assign(first, admin.accessToken, otherOrderId).expect(409);
    const unassigned = await api().get(adminList).auth(admin.accessToken, { type: 'bearer' })
      .query({ taskType: 'DELIVERY_TO_CLIENT', assignment: 'unassigned' }).expect(200);
    const ids = (unassigned.body.data.items as Array<{ id: string; orderId: string }>)
      .filter((row) => row.orderId === orderId).map((row) => row.id);
    expect(ids).toHaveLength(2);
    await dataSource.query("UPDATE order_tasks SET status = 'IN_PROGRESS' WHERE id = $1", [ids[0]]);
    await assign(first).expect(409);
    await dataSource.query("UPDATE order_tasks SET status = 'PENDING' WHERE id = $1", [ids[0]]);
    await dataSource.query(`ALTER TABLE order_tasks ADD CONSTRAINT phase7a_injected_failure
      CHECK (id <> '${ids[0]}'::uuid OR assigned_employee_id IS NULL)`);
    try {
      await assign(first).expect(500);
      expect(await dataSource.query('SELECT assigned_employee_id FROM order_tasks WHERE id = ANY($1::uuid[])', [ids]))
        .toEqual([{ assigned_employee_id: null }, { assigned_employee_id: null }]);
    } finally {
      await dataSource.query('ALTER TABLE order_tasks DROP CONSTRAINT phase7a_injected_failure');
    }
    const results = await Promise.all([assign(first), assign(second)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = results[0].status === 200 ? { id: first, token: worker.accessToken }
      : { id: second, token: alternative.accessToken };
    const rows = await dataSource.query<Array<{ assigned_employee_id: string; assigned_by: string; assigned_at: Date; status: string }>>(
      'SELECT assigned_employee_id, assigned_by, assigned_at, status FROM order_tasks WHERE id = ANY($1::uuid[]) ORDER BY id', [ids],
    );
    expect(rows).toEqual(Array.from({ length: 2 }, () => ({
      assigned_employee_id: winner.id, assigned_by: admin.id, assigned_at: expect.any(Date), status: 'ASSIGNED',
    })));
    expect(rows[0].assigned_at).toEqual(rows[1].assigned_at);
    await expect(dataSource.query('UPDATE order_tasks SET assigned_employee_id = $1 WHERE id = $2',
      [winner.id === first ? second : first, ids[0]])).rejects.toThrow('all client deliveries for an order use one employee');
    await assign(winner.id).expect(200).expect(({ body }) => expect(body.data).toEqual({
      orderId, employeeId: winner.id, taskIds: expect.arrayContaining(ids),
    }));
    expect(await dataSource.query('SELECT DISTINCT assigned_at FROM order_tasks WHERE id = ANY($1::uuid[])', [ids]))
      .toEqual([{ assigned_at: rows[0].assigned_at }]);
    expect(await dataSource.query('SELECT status FROM orders WHERE id = $1', [orderId])).toEqual([{ status: 'ASSIGNED' }]);
    expect(await dataSource.query('SELECT DISTINCT assigned_employee_id FROM order_tasks WHERE id = ANY($1::uuid[])',
      [unrelated.map(({ id }) => id)])).toEqual([{ assigned_employee_id: second }]);
    const readPage = (cursor?: string) => api().get(list).auth(winner.token, { type: 'bearer' })
      .query({ taskType: 'DELIVERY_TO_CLIENT', status: 'ASSIGNED', pageSize: 1, ...(cursor ? { cursor } : {}) }).expect(200);
    const page = await readPage();
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.nextCursor).toEqual(expect.any(String));
    const next = await readPage(page.body.data.nextCursor);
    expect(next.body.data.items).toHaveLength(1);
    expect([page.body.data.items[0].id, next.body.data.items[0].id].sort()).toEqual(ids.sort());
    await api().get(list + '/' + ids[0]).auth(winner.token, { type: 'bearer' }).expect(200);
    await dataSource.query('UPDATE employees SET is_active = false WHERE id = $1', [winner.id]);
    await api().get(list).auth(winner.token, { type: 'bearer' }).expect(403);
    await api().get(list + '/' + ids[0]).auth(winner.token, { type: 'bearer' }).expect(403);
    await api().delete(employees + '/' + winner.id).auth(admin.accessToken, { type: 'bearer' }).expect(204);
    await api().get(list).auth(winner.token, { type: 'bearer' }).expect(403);
    await api().get(list + '/' + ids[0]).auth(winner.token, { type: 'bearer' }).expect(403);
  }, 30000);
  it('dispatches and completes Phase 7B CASH delivery atomically', async () => {
    const [{ database }] = await dataSource.query<Array<{ database: string }>>('SELECT current_database() AS database');
    if (database !== testDatabase || !/^kanz_auth_e2e_[0-9]+_[0-9]+_test$/.test(database)) throw new Error('Disposable database required');
    const admin = await actor(45, 'ADMIN');
    const worker = await actor(46);
    const other = await actor(47);
    const customer = await actor(48);
    const add = async (userId: string, employeeCode: string) => (await api().post('/api/v1/admin/employees')
      .auth(admin.accessToken, { type: 'bearer' }).send({ userId, employeeCode }).expect(201)).body.data.id as string;
    const employee = await add(worker.id, 'PHASE7B-WORKER');
    await add(other.id, 'PHASE7B-OTHER');
    const [{ id: companyLocationId }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO company_locations(name,city,area,street) VALUES ('Warehouse','City','Area','Street') RETURNING id",
    );
    const ids = await seedDeliveryTasks(admin.id, customer.id, null, 'PHASE7B-CASH', 2);
    const [{ id: orderId }] = await dataSource.query<Array<{ id: string }>>("SELECT id FROM orders WHERE order_number = 'PHASE7B-CASH'");
    await dataSource.query(`UPDATE units SET shipment_status = 'RECEIVED', company_received_at = now(), company_received_by = $1
      WHERE id IN (SELECT i.unit_id FROM order_items i JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $2)`, [admin.id, orderId]);
    const [{ id: payment }] = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO payments(order_id,user_id,amount,payment_method)
       SELECT id,user_id,total_amount,'CASH' FROM orders WHERE id = $1 RETURNING id`, [orderId],
    );
    const assign = (id: string, target: string) => api().patch('/api/v1/admin/orders/' + id + '/delivery-assignment')
      .auth(admin.accessToken, { type: 'bearer' }).send({ employeeId: target });
    const delivery = (id: string, action: string, body: object, token = worker.accessToken) =>
      api().patch('/api/v1/delivery/orders/' + id + '/' + action).auth(token, { type: 'bearer' }).send(body);
    const cash = { cashPaymentReceived: true, amount: '250.00', currency: 'SYP' };
    await delivery(orderId, 'dispatch', { companyLocationId }).expect(403);
    await assign(orderId, employee).expect(200);
    await delivery(orderId, 'dispatch', { companyLocationId }, other.accessToken).expect(403);
    await delivery(orderId, 'handover', cash).expect(409);
    await delivery(orderId, 'dispatch', { companyLocationId }).expect(200);
    await delivery(orderId, 'dispatch', { companyLocationId }).expect(409);
    await delivery(orderId, 'handover', cash, other.accessToken).expect(403);
    await delivery(orderId, 'handover', { ...cash, amount: '199.00' }).expect(409);
    await delivery(orderId, 'handover', { ...cash, currency: 'USD' }).expect(400);
    await delivery(orderId, 'handover', { ...cash, cashPaymentReceived: false }).expect(409);
    const paymentStatus = () => dataSource.query('SELECT status FROM payments WHERE id = $1', [payment]);
    expect(await paymentStatus()).toEqual([{ status: 'PENDING' }]);
    await dataSource.query(`ALTER TABLE order_status_history ADD CONSTRAINT phase7b_injected_failure
      CHECK (order_id <> '${orderId}'::uuid OR to_status <> 'RECEIVED')`);
    try {
      await delivery(orderId, 'handover', cash).expect(500);
      expect(await paymentStatus()).toEqual([{ status: 'PENDING' }]);
      expect(await dataSource.query('SELECT status FROM orders WHERE id = $1', [orderId])).toEqual([{ status: 'SENT' }]);
      expect(await dataSource.query('SELECT id FROM cash_remittances WHERE payment_id = $1', [payment])).toEqual([]);
      expect(await dataSource.query('SELECT id FROM ledger_entries WHERE payment_id = $1', [payment])).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE order_status_history DROP CONSTRAINT phase7b_injected_failure');
    }
    const results = await Promise.all([delivery(orderId, 'handover', cash), delivery(orderId, 'handover', cash)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await paymentStatus()).toEqual([{ status: 'PAID' }]);
    expect(await dataSource.query('SELECT employee_id, amount FROM cash_remittances WHERE payment_id = $1', [payment]))
      .toEqual([{ employee_id: employee, amount: '250.00' }]);
    expect(await dataSource.query('SELECT amount, currency FROM ledger_entries WHERE payment_id = $1', [payment]))
      .toEqual([{ amount: '250.00', currency: 'SYP' }]);
    expect(await dataSource.query('SELECT to_status, changed_by FROM order_status_history WHERE order_id = $1 ORDER BY created_at', [orderId]))
      .toEqual([{ to_status: 'ASSIGNED', changed_by: admin.id }, { to_status: 'SENT', changed_by: worker.id },
        { to_status: 'RECEIVED', changed_by: worker.id }]);
    expect(await dataSource.query("SELECT status FROM order_tasks WHERE id = ANY($1::uuid[]) AND task_type = 'RETURN_PICKUP'", [ids.map(({ id }) => id)]))
      .toEqual([{ status: 'PENDING' }, { status: 'PENDING' }]);
    await api().patch('/api/v1/admin/orders/' + orderId + '/return-assignment')
      .auth(admin.accessToken, { type: 'bearer' }).send({ employeeId: employee }).expect(200);
    const [cashItem] = await dataSource.query<Array<{ taskId: string; itemId: string; unitId: string }>>(`
      SELECT t.id AS "taskId", i.id AS "itemId", i.unit_id AS "unitId"
      FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id JOIN order_lines l ON l.id = i.order_line_id
      WHERE l.order_id = $1 AND t.task_type = 'RETURN_PICKUP' ORDER BY t.id LIMIT 1
    `, [orderId]);
    await api().patch('/api/v1/delivery/tasks/' + cashItem.taskId + '/return-pickup')
      .auth(worker.accessToken, { type: 'bearer' }).send({ unitId: cashItem.unitId, companyLocationId, outcome: 'PICKED_UP',
        inspection: { conditionGrade: 'GOOD', insuranceDecision: 'GOOD' } }).expect(200);
    const [{ id: cashReport }] = await dataSource.query<Array<{ id: string }>>(
      "SELECT id FROM condition_reports WHERE order_item_id = $1 AND stage = 'RETURN'", [cashItem.itemId]);
    const refundCash = (cashReceivedConfirmed: boolean) => api()
      .post('/api/v1/orders/' + orderId + '/items/' + cashItem.itemId + '/insurance/settle')
      .auth(worker.accessToken, { type: 'bearer' }).set('Idempotency-Key', 'phase7e-cash-attestation')
      .send({ conditionReportId: cashReport, cashReceivedConfirmed });
    await refundCash(false).expect(409);
    expect(await dataSource.query('SELECT id FROM insurance_settlements WHERE order_item_id = $1', [cashItem.itemId])).toEqual([]);
    await refundCash(true).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ amount: '25.00', refundMethod: 'CASH', refundReference: null });
    });
    expect(await dataSource.query('SELECT cash_received_confirmed FROM insurance_settlements WHERE order_item_id = $1', [cashItem.itemId]))
      .toEqual([{ cash_received_confirmed: true }]);
    expect(await paymentStatus()).toEqual([{ status: 'PAID' }]);
  }, 30000);

  async function phase8AuditActor(label: string, role: 'CLIENT' | 'ADMIN' | 'EMPLOYEE' | 'SUPER_ADMIN', provider = false) {
    const phone = '+121' + (BigInt('0x' + randomBytes(7).toString('hex')) % 10000000000n).toString().padStart(10, '0');
    const [{ id }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO users (full_name, phone, password_hash, phone_verified_at, business_name, owner_verified,
        business_description, business_city)
      VALUES ($1,$2,'test fixture',now(),$3::text,$4,$3::text,$3::text) RETURNING id
    `, [label, phone, provider ? 'Audit Provider' : null, provider]);
    await dataSource.query('INSERT INTO user_roles SELECT $1,id FROM roles WHERE name = $2', [id, role]);
    let employeeId: string | null = null;
    if (role === 'EMPLOYEE') {
      const [employee] = await dataSource.query<Array<{ id: string }>>(
        'INSERT INTO employees (user_id,employee_code) VALUES ($1,$2) RETURNING id', [id, label],
      );
      employeeId = employee.id;
    }
    const jwt = new JwtService();
    const sign = (expiresIn: number) => jwt.sign({ sub: id, roles: [role], permissions: [], employeeId, provider },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn });
    return { id, employeeId, accessToken: sign(900), expired: sign(-60) };
  }

  it('Phase 9 HTTP audit protects existing payouts, cash attestations and owner history', async () => {
    const admin = await phase8AuditActor('Phase9 Admin', 'ADMIN');
    const root = await phase8AuditActor('Phase9 Super Admin', 'SUPER_ADMIN');
    const owner = await phase8AuditActor('Phase9 owner', 'CLIENT', true);
    const outsider = await phase8AuditActor('Phase9 other owner', 'CLIENT', true);
    const customer = await phase8AuditActor('Phase9 customer', 'CLIENT');
    const employee = await phase8AuditActor('Phase9 employee', 'EMPLOYEE');
    const technician = await phase8AuditActor('Phase9 technician', 'EMPLOYEE');
    await dataSource.query("INSERT INTO technicians(employee_id, full_name) VALUES ($1,'Phase9 Technician')", [technician.employeeId]);
    await seedDeliveryTasks(owner.id, customer.id, null, 'PHASE9-OWNER-1', 1);
    await seedDeliveryTasks(owner.id, customer.id, null, 'PHASE9-OWNER-2', 1);
    await seedDeliveryTasks(outsider.id, customer.id, null, 'PHASE9-OWNER-3', 1);
    const rows = await dataSource.query<Array<{ id: string; orderId: string; ownerId: string }>>(`
      WITH snapshot AS (
        SELECT l.order_id, i.id AS item_id, i.owner_user_id, i.owner_amount, o.order_number
        FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN order_items i ON i.order_line_id = l.id
        WHERE o.order_number LIKE 'PHASE9-OWNER-%'
      ), new_payouts AS (
        INSERT INTO payouts(order_id, owner_user_id, amount, payout_method, created_at)
        SELECT order_id, owner_user_id, owner_amount, 'CASH',
          '2031-02-20T10:00:00.000100Z'::timestamptz + right(order_number,1)::int * interval '1 microsecond'
        FROM snapshot RETURNING *
      ), new_items AS (
        INSERT INTO payout_items(payout_id, order_item_id, amount)
        SELECT p.id,s.item_id,s.owner_amount FROM snapshot s JOIN new_payouts p USING(order_id)
      )
      SELECT id, order_id AS "orderId", owner_user_id AS "ownerId" FROM new_payouts ORDER BY created_at DESC
    `);
    const [foreign, own, earlier] = rows;
    const list = '/api/v1/admin/payouts';
    const earnings = '/api/v1/owner/earnings';
    const approve = list + '/' + own.id + '/approve';
    const confirm = list + '/' + own.id + '/confirm';
    const bearer = { type: 'bearer' as const };
    const endpoints = [['get', list], ['get', earnings], ['patch', approve], ['post', confirm]] as const;
    const runtime = createWorkingSwagger(app);
    const validator = addFormats(new Ajv2020({ strict: false }));
    const responseMatches = (method: 'get' | 'patch' | 'post', path: string, status = 200) =>
      ({ body }: { body: unknown }) => {
        const definition = runtime.paths[path.replace(own.id, '{payoutId}')][method]?.responses[status];
        if (!definition || '$ref' in definition) throw new Error('Missing payout response definition');
        const schema = definition.content?.['application/json']?.schema;
        if (!schema) throw new Error('Missing payout response schema');
        const validate = validator.compile({ ...schema, components: runtime.components });
        if (!validate(body)) throw new Error(validator.errorsText(validate.errors));
      };
    for (const [method, path] of endpoints) {
      for (const token of [undefined, 'not-a-token', admin.expired]) {
        const call = api()[method](path);
        if (token) call.auth(token, bearer);
        await call.expect(401).expect(responseMatches(method, path, 401));
      }
      for (const actor of [root, employee, technician, ...(path === earnings ? [admin] : [owner, customer])]) {
        await api()[method](path).auth(actor.accessToken, bearer).expect(403).expect(responseMatches(method, path, 403));
      }
    }
    const first = await api().get(earnings).auth(owner.accessToken, bearer).query({ pageSize: 1 }).expect(200)
      .expect(responseMatches('get', earnings));
    expect(first.body.data.payouts).toEqual([{
      id: own.id, amount: '85.00', currency: 'SYP', payoutMethod: 'CASH', status: 'PENDING',
      paymentReference: null, createdAt: '2031-02-20T10:00:00.000Z',
    }]);
    await api().get(earnings).auth(owner.accessToken, bearer).query({ cursor: first.body.data.nextCursor }).expect(200)
      .expect(({ body }) => expect(body.data.payouts.map(({ id }: { id: string }) => id)).toEqual([earlier.id]));
    await api().get(earnings).auth(outsider.accessToken, bearer).query({ cursor: first.body.data.nextCursor }).expect(400)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_CURSOR'));
    await api().get(earnings).auth(outsider.accessToken, bearer).expect(200)
      .expect(({ body }) => expect(body.data.payouts.map(({ id }: { id: string }) => id)).toEqual([foreign.id]));
    await api().get('/api/v1/orders/' + own.orderId).auth(owner.accessToken, bearer).expect(404);
    await api().get(list).auth(admin.accessToken, bearer).expect(200).expect(responseMatches('get', list))
      .expect(({ body }) => expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: own.id })])));
    const adminPage = await api().get(list).auth(admin.accessToken, bearer).query({ pageSize: 1 }).expect(200);
    expect(adminPage.body.data.items[0].id).toBe(foreign.id);
    await api().get(list).auth(admin.accessToken, bearer).query({ pageSize: 1, cursor: adminPage.body.data.nextCursor }).expect(200)
      .expect(({ body }) => expect(body.data.items[0].id).toBe(own.id));
    const submit = (body: object, key = 'phase9-cash-confirm') => api().post(confirm).auth(admin.accessToken, bearer)
      .set('Idempotency-Key', key).send(body);
    const [{ id: original }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO payments(order_id,user_id,amount,payment_method)
      SELECT id,user_id,total_amount,'CASH' FROM orders WHERE id = $1 RETURNING id
    `, [own.orderId]);
    const collectionRequired = ({ body }: { body: { error: { code: string } } }) =>
      expect(body.error.code).toBe('ORIGINAL_CUSTOMER_COLLECTION_REQUIRED');
    await submit({ method: 'CASH', cashReceivedConfirmed: true }).expect(409).expect(collectionRequired);
    await api().patch(approve).auth(admin.accessToken, bearer).expect(409).expect(collectionRequired);
    await expect(dataSource.query("UPDATE payouts SET status = 'APPROVED' WHERE id = $1", [own.id]))
      .rejects.toThrow('Verified original customer collection is required');
    const [{ id: warehouse }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO company_locations(name,city,area,street) VALUES ('Phase9','Depot','Depot','Depot') RETURNING id
    `);
    await dataSource.query(`
      UPDATE units SET shipment_status = 'RECEIVED', company_received_at = now(), company_received_by = $2
      WHERE id IN (SELECT i.unit_id FROM order_items i JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $1)
    `, [own.orderId, admin.id]);
    await api().patch('/api/v1/admin/orders/' + own.orderId + '/delivery-assignment').auth(admin.accessToken, bearer)
      .send({ employeeId: employee.employeeId }).expect(200);
    await api().patch('/api/v1/delivery/orders/' + own.orderId + '/dispatch').auth(employee.accessToken, bearer)
      .send({ companyLocationId: warehouse }).expect(200);
    await api().patch('/api/v1/delivery/orders/' + own.orderId + '/handover').auth(employee.accessToken, bearer)
      .send({ cashPaymentReceived: true, amount: '100.00', currency: 'SYP' }).expect(200);
    const approvals = await Promise.all([api().patch(approve).auth(admin.accessToken, bearer), api().patch(approve).auth(admin.accessToken, bearer)]);
    expect(approvals.map(({ status }) => status).sort()).toEqual([200, 409]);
    for (const result of approvals) responseMatches('patch', approve, result.status)(result);
    for (const body of [{ method: 'CASH' }, { method: 'CASH', cashReceivedConfirmed: false },
      { method: 'CASH', cashReceivedConfirmed: 'true' }, { method: 'CASH', cashReceivedConfirmed: null },
      { method: 'ONLINE_MOCK', cashReceivedConfirmed: true }, { method: 'CASH', amount: '85.00' }]) {
      await submit(body).expect(400);
    }
    await dataSource.query(`ALTER TABLE ledger_entries ADD CONSTRAINT phase9_injected_ledger_failure
      CHECK (payout_id IS DISTINCT FROM '${own.id}'::uuid) NOT VALID`);
    const valid = { method: 'CASH', cashReceivedConfirmed: true };
    try {
      await submit(valid).expect(500);
      expect(await dataSource.query('SELECT status, paid_at FROM payouts WHERE id = $1', [own.id]))
        .toEqual([{ status: 'APPROVED', paid_at: null }]);
      expect(await dataSource.query('SELECT id FROM payout_confirmations WHERE payout_id = $1', [own.id])).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE ledger_entries DROP CONSTRAINT phase9_injected_ledger_failure');
    }
    const [paid, replay] = await Promise.all([submit(valid).expect(200).expect(responseMatches('post', confirm)), submit(valid).expect(200)]);
    expect(replay.body).toEqual(paid.body);
    expect(paid.body.data).toMatchObject({ status: 'PAID', method: 'CASH', amount: '85.00', currency: 'SYP' });
    expect(await dataSource.query('SELECT amount, confirmed_by, owner_payment_received_at FROM payout_confirmations WHERE payout_id = $1', [own.id]))
      .toEqual([{ amount: '85.00', confirmed_by: admin.id, owner_payment_received_at: expect.any(Date) }]);
    expect(await dataSource.query('SELECT entry_type, amount FROM ledger_entries WHERE payout_id = $1', [own.id]))
      .toEqual([{ entry_type: 'OWNER_PAYOUT_PAID', amount: '85.00' }]);
    expect(await dataSource.query('SELECT payment_id FROM ledger_entries WHERE payout_id = $1', [own.id]))
      .toEqual([{ payment_id: original }]);
    expect(await dataSource.query('SELECT status FROM orders WHERE id = $1', [own.orderId])).toEqual([{ status: 'RECEIVED' }]);
  }, 30000);

  it('creates a Phase 9 obligation at quality before collection and keeps payout approval blocked', async () => {
    const admin = await phase8AuditActor('Phase9 unpaid admin', 'ADMIN');
    const employee = await phase8AuditActor('Phase9 unpaid employee', 'EMPLOYEE');
    const provider = await phase8AuditActor('Phase9 unpaid owner', 'CLIENT', true);
    const customer = await phase8AuditActor('Phase9 unpaid customer', 'CLIENT');
    await seedDeliveryTasks(provider.id, customer.id, null, 'PHASE9-QUALITY-UNPAID', 1);
    const [{ id: orderId }] = await dataSource.query<Array<{ id: string }>>(
      "SELECT id FROM orders WHERE order_number = 'PHASE9-QUALITY-UNPAID'",
    );
    const [{ id: paymentId }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO payments(order_id,user_id,amount,payment_method)
      SELECT id,user_id,total_amount,'CASH' FROM orders WHERE id = $1 RETURNING payments.id
    `, [orderId]);
    const [{ id: companyLocationId }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO company_locations(name,city,area,street) VALUES ('Unpaid fixture','Depot','Depot','Depot') RETURNING id
    `);
    const bearer = { type: 'bearer' as const };
    const adminOrder = '/api/v1/admin/orders/' + orderId;
    await api().patch(adminOrder + '/delivery-assignment').auth(admin.accessToken, bearer)
      .send({ employeeId: employee.employeeId }).expect(200);
    // Fixture for an order with operational handover evidence and outstanding collection.
    // A standard new CASH handover records full collection and cannot create this state.
    const [{ id: outboundId }] = await dataSource.query<Array<{ id: string }>>(`
      WITH completed AS (
        UPDATE order_tasks SET status = 'COMPLETED', started_at = now(), completed_at = now(), company_location_id = $2,
          client_address_id = (SELECT delivery_address_id FROM order_lines WHERE order_id = $1)
        WHERE task_type = 'DELIVERY_TO_CLIENT' AND order_item_id IN (
          SELECT i.id FROM order_items i JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $1
        ) RETURNING id
      ) SELECT id FROM completed
    `, [orderId, companyLocationId]);
    await dataSource.query("UPDATE orders SET status = 'RECEIVED' WHERE id = $1", [orderId]);
    const [{ taskId, unitId }] = await dataSource.query<Array<{ taskId: string; unitId: string }>>(`
      SELECT t.id AS "taskId", i.unit_id AS "unitId" FROM order_tasks t
      JOIN order_items i ON i.id = t.order_item_id JOIN order_lines l ON l.id = i.order_line_id
      WHERE l.order_id = $1 AND t.task_type = 'RETURN_PICKUP'
    `, [orderId]);
    await api().patch(adminOrder + '/return-assignment').auth(admin.accessToken, bearer)
      .send({ employeeId: employee.employeeId }).expect(200);
    await api().patch('/api/v1/delivery/tasks/' + taskId + '/return-pickup').auth(employee.accessToken, bearer)
      .send({ unitId, companyLocationId, outcome: 'PICKED_UP', inspection: { conditionGrade: 'GOOD', insuranceDecision: 'NOT_GOOD' } }).expect(200);
    const [{ id: payoutId }] = await dataSource.query<Array<{ id: string }>>('SELECT id FROM payouts WHERE order_id = $1', [orderId]);
    expect(await dataSource.query(`
      SELECT o.status AS order_status, p.status AS payment_status, po.status, po.amount, po.payout_method
      FROM payouts po JOIN orders o ON o.id = po.order_id JOIN payments p ON p.order_id = o.id WHERE po.id = $1
    `, [payoutId])).toEqual([{ order_status: 'QUALITY_CHECKED', payment_status: 'PENDING', status: 'PENDING', amount: '85.00', payout_method: null }]);
    const payoutPath = '/api/v1/admin/payouts/' + payoutId;
    const approve = () => api().patch(payoutPath + '/approve').auth(admin.accessToken, bearer);
    const confirm = () => api().post(payoutPath + '/confirm').auth(admin.accessToken, bearer)
      .set('Idempotency-Key', 'phase9-unpaid-payout').send({ method: 'ONLINE_MOCK' });
    await approve().expect(409).expect(({ body }) => expect(body.error.code).toBe('ORIGINAL_CUSTOMER_COLLECTION_REQUIRED'));
    await confirm().expect(409).expect(({ body }) => expect(body.error.code).toBe('ORIGINAL_CUSTOMER_COLLECTION_REQUIRED'));
    expect(await dataSource.query('SELECT id FROM ledger_entries WHERE payout_id = $1', [payoutId])).toEqual([]);
    // Record matching original collection on the exceptional fixture. The normal handover route is covered separately.
    await dataSource.transaction(async (manager) => {
      await manager.query(`
        INSERT INTO cash_remittances(payment_id,employee_id,order_task_id,amount,received_at)
        VALUES ($1,$2,$3,100,now())
      `, [paymentId, employee.employeeId, outboundId]);
      await manager.query(`
        INSERT INTO ledger_entries(order_id,payment_id,entry_type,amount,created_by)
        VALUES ($1,$2,'CHECKOUT_PAYMENT_COLLECTED',100,$3)
      `, [orderId, paymentId, employee.id]);
      await manager.query("UPDATE payments SET status = 'PAID', paid_at = now() WHERE id = $1", [paymentId]);
    });
    await approve().expect(200);
    const paid = await confirm().expect(200);
    await dataSource.query("UPDATE payments SET status = 'FAILED' WHERE id = $1", [paymentId]);
    await confirm().expect(200).expect(({ body }) => expect(body).toEqual(paid.body));
    expect(await dataSource.query('SELECT payment_id FROM ledger_entries WHERE payout_id = $1', [payoutId]))
      .toEqual([{ payment_id: paymentId }]);
    expect(await dataSource.query('SELECT status FROM orders WHERE id = $1', [orderId]))
      .toEqual([{ status: 'QUALITY_CHECKED' }]);
  }, 30000);

  const phase8Operations = [
    { method: 'get', path: '/api/v1/admin/orders/{orderId}/technician-visit', id: 'AdminTechnicianVisitsController_review_v1', role: 'ADMIN' },
    { method: 'patch', path: '/api/v1/admin/orders/{orderId}/technician-visit/assignment', id: 'AdminTechnicianVisitsController_assign_v1', role: 'ADMIN' },
    { method: 'post', path: '/api/v1/admin/orders/{orderId}/technician-visit/cash-refund', id: 'AdminTechnicianVisitsController_confirmCashRefund_v1', role: 'ADMIN' },
    { method: 'get', path: '/api/v1/technician/orders/{orderId}/visit', id: 'TechnicianVisitsController_detail_v1', role: 'TECHNICIAN' },
    { method: 'post', path: '/api/v1/technician/orders/{orderId}/visit/completion', id: 'TechnicianVisitsController_complete_v1', role: 'TECHNICIAN' },
  ] as const;

  it('Phase 8 scoped audit verifies the five route contracts, authentication and authorization', async () => {
    const admin = await phase8AuditActor('Phase8 contract admin', 'ADMIN');
    const technician = await phase8AuditActor('Phase8 contract technician', 'EMPLOYEE');
    const unrelated = await phase8AuditActor('Phase8 contract unrelated', 'EMPLOYEE');
    const employee = await phase8AuditActor('Phase8 contract employee', 'EMPLOYEE');
    const client = await phase8AuditActor('Phase8 contract customer', 'CLIENT');
    const provider = await phase8AuditActor('Phase8 contract provider', 'CLIENT', true);
    const [{ id: technicianId }] = await dataSource.query<Array<{ id: string }>>(`
      INSERT INTO technicians (employee_id,full_name) VALUES ($1,'Contract technician'),($2,'Unrelated technician') RETURNING id
    `, [technician.employeeId, unrelated.employeeId]);
    await seedDeliveryTasks(admin.id, client.id, null, 'PHASE8-CONTRACT', 1, technicianId, 17, '2031-02-20T10:00:00Z');
    await seedDeliveryTasks(admin.id, client.id, null, 'PHASE8-NO-VISIT', 1);
    const [{ id: orderId }] = await dataSource.query<Array<{ id: string }>>("SELECT id FROM orders WHERE order_number = 'PHASE8-CONTRACT'");
    const [{ id: noVisit }] = await dataSource.query<Array<{ id: string }>>("SELECT id FROM orders WHERE order_number = 'PHASE8-NO-VISIT'");
    const [{ id: missing }] = await dataSource.query<Array<{ id: string }>>('SELECT gen_random_uuid() AS id');
    const runtime = createWorkingSwagger(app);
    const served = (await api().get('/docs-json').expect(200)).body as OpenAPIObject;
    await api().get('/docs-yaml').expect(200).expect(({ text }) => {
      const servedYaml = parse(text) as OpenAPIObject;
      for (const { path, method } of phase8Operations) expect(servedYaml.paths[path]?.[method]).toEqual(runtime.paths[path]?.[method]);
    });
    const frontend = parse(readFileSync('Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml', 'utf8')) as OpenAPIObject;
    const collection = JSON.parse(readFileSync('tests/fixtures/Kanz-Tools-Auth.postman_collection.json', 'utf8')) as {
      item: Array<{ name: string; item: Array<{ request: { url: string; method: string; auth: { bearer: Array<{ value: string }> };
        body?: { raw: string } } }> }>;
    };
    const examples = collection.item.find(({ name }) => name === 'Technician visits')?.item ?? [];
    expect(examples).toHaveLength(5);
    const router = app.getHttpAdapter().getInstance() as { router: { stack: {
      route?: { path: string; methods: Record<string, boolean> };
    }[] } };
    const validator = addFormats(new Ajv2020({ strict: false }));
    const checkoutBodies = [{}, { technicianId }, { cashDisbursed: true }, {}, { outcome: 'COMPLETED' }];
    const headers = { type: 'bearer' as const };
    const send = (index: number, id: string, token?: string, body: object | string = checkoutBodies[index]) => {
      const { method, path } = phase8Operations[index];
      const response = api()[method](path.replace('{orderId}', id));
      if (token) response.auth(token, headers);
      if (method !== 'get') response.type('json').send(body);
      return response;
    };
    const check = (index: number, status: number, code?: string, message?: string) =>
      ({ body }: { body: unknown }) => {
        const { method, path } = phase8Operations[index];
        const response = runtime.paths[path][method]?.responses[status];
        if (!response || '$ref' in response) throw new Error('Missing documented response ' + status);
        const schema = response.content?.['application/json']?.schema;
        expect(schema).toBeDefined();
        const valid = validator.compile({ ...schema, components: runtime.components });
        if (!valid(body)) throw new Error(validator.errorsText(valid.errors));
        if (code) expect(body).toMatchObject({ error: { code, ...(message ? { message } : {}) } });
      };

    for (const [index, { method, path, id, role }] of phase8Operations.entries()) {
      const operation = runtime.paths[path]?.[method];
      expect(operation).toMatchObject({ operationId: id, security: [{ bearer: [] }] });
      expect(frontend.paths[path]?.[method]).toEqual(operation);
      expect(served.paths[path]?.[method]).toEqual(operation);
      const registered = router.router.stack.find(({ route }) => route?.path === path.replace('{orderId}', ':orderId'));
      expect(registered?.route?.methods[method]).toBe(true);
      const example = examples.find(({ request }) => request.method === method.toUpperCase()
        && request.url.replace('{{baseUrl}}', '').replace('{{checkoutOrderId}}', '{orderId}') === path);
      expect(example?.request.auth.bearer[0].value).toBe(role === 'ADMIN' ? '{{adminAccessToken}}' : '{{technicianAccessToken}}');
      if (method !== 'get') {
        const requestBody = operation?.requestBody;
        if (!requestBody || '$ref' in requestBody) throw new Error('Missing documented request body');
        const body = JSON.parse(example!.request.body!.raw.replace('{{technicianId}}', technicianId));
        expect(validator.validate(requestBody.content['application/json'].schema!, body)).toBe(true);
      }

      const authorized = role === 'ADMIN' ? admin : technician;
      for (const token of [undefined, 'not-a-jwt', authorized.expired]) {
        await send(index, orderId, token).expect(401).expect(check(index, 401, 'UNAUTHORIZED'));
      }
      for (const actor of [client, provider, ...(role === 'ADMIN' ? [employee, unrelated, technician] : [admin])]) {
        await send(index, orderId, actor.accessToken).expect(403).expect(check(index, 403, 'FORBIDDEN'));
      }
      for (const order of [missing, noVisit]) {
        await send(index, order, authorized.accessToken).expect(404)
          .expect(check(index, 404, 'NOT_FOUND', 'TECHNICIAN_VISIT_NOT_FOUND'));
      }
      await send(index, 'invalid', authorized.accessToken).expect(400).expect(check(index, 400, 'BAD_REQUEST'));
    }

    await send(0, orderId, admin.accessToken).expect(200).expect(check(0, 200)).expect(({ body }) => {
      expect(body.data).toMatchObject({ status: 'PENDING', technicianId: null, assignedAt: null, fee: '17.00',
        startsAt: '2031-02-20T10:00:00.000Z', endsAt: '2031-02-20T11:00:00.000Z',
        evidence: null, feeDecision: null, refund: null, history: [] });
    });
    for (const [index, token] of [[1, admin.accessToken], [2, admin.accessToken], [4, technician.accessToken]] as const) {
      await send(index, orderId, token, '{').expect(400).expect(check(index, 400, 'BAD_REQUEST'));
      await send(index, orderId, token, {}).expect(400).expect(check(index, 400, 'VALIDATION_ERROR'));
      await send(index, orderId, token, { ...checkoutBodies[index], unexpected: true }).expect(400)
        .expect(check(index, 400, 'VALIDATION_ERROR'));
    }
    await send(1, orderId, admin.accessToken, { technicianId: 'invalid' }).expect(400).expect(check(1, 400, 'VALIDATION_ERROR'));
    await send(1, orderId, admin.accessToken, { technicianId: missing }).expect(409)
      .expect(check(1, 409, 'CONFLICT', 'TECHNICIAN_NOT_ELIGIBLE'));
    await send(2, orderId, admin.accessToken).expect(409).expect(check(2, 409, 'CONFLICT', 'FAILED_TECHNICIAN_VISIT_REQUIRED'));
    for (const cashDisbursed of [false, 'true', null]) {
      await send(2, orderId, admin.accessToken, { cashDisbursed }).expect(400).expect(check(2, 400, 'VALIDATION_ERROR'));
    }
    for (const field of ['actorUserId', 'orderId', 'reservationId', 'technicianId', 'submittedAt']) {
      await send(4, orderId, technician.accessToken, { outcome: 'COMPLETED', [field]: missing }).expect(400)
        .expect(check(4, 400, 'VALIDATION_ERROR'));
    }
    const assigned = await send(1, orderId, admin.accessToken).expect(200).expect(check(1, 200));
    await send(1, orderId, admin.accessToken).expect(200).expect(({ body }) => expect(body).toEqual(assigned.body));
    for (const token of [employee.accessToken, unrelated.accessToken]) {
      await send(3, orderId, token).expect(404).expect(check(3, 404, 'NOT_FOUND', 'TECHNICIAN_VISIT_NOT_FOUND'));
      await send(4, orderId, token).expect(404).expect(check(4, 404, 'NOT_FOUND', 'TECHNICIAN_VISIT_NOT_FOUND'));
    }
    await dataSource.query('UPDATE technicians SET is_active = false WHERE id = $1', [technicianId]);
    await send(3, orderId, technician.accessToken).expect(404).expect(check(3, 404, 'NOT_FOUND', 'TECHNICIAN_VISIT_NOT_FOUND'));
    await send(4, orderId, technician.accessToken).expect(404).expect(check(4, 404, 'NOT_FOUND', 'TECHNICIAN_VISIT_NOT_FOUND'));
    await dataSource.query('UPDATE technicians SET is_active = true WHERE id = $1', [technicianId]);
    await send(3, orderId, technician.accessToken).expect(200).expect(check(3, 200));
    await send(4, orderId, technician.accessToken).expect(200).expect(check(4, 200));
    await send(4, orderId, technician.accessToken, { outcome: 'UNABLE_TO_COMPLETE' }).expect(409)
      .expect(check(4, 409, 'CONFLICT', 'TECHNICIAN_OUTCOME_ALREADY_RECORDED'));
    expect(await dataSource.query('SELECT count(*)::int AS count FROM technician_assignment_history WHERE reservation_id IN (SELECT id FROM technician_reservations WHERE order_id = $1)',
      [orderId])).toEqual([{ count: 1 }]);
  }, 30000);

  it('Phase 8 scoped audit verifies visit business rules and PostgreSQL state', async () => {
    const admin = await phase8AuditActor('Phase8 business admin', 'ADMIN');
    const worker = await phase8AuditActor('Phase8 business worker', 'EMPLOYEE');
    const other = await phase8AuditActor('Phase8 business technician', 'EMPLOYEE');
    const customer = await phase8AuditActor('Phase8 business customer', 'CLIENT');
    const employee = worker.employeeId!;
    const different = other.employeeId!;
    const [{ id: companyLocationId }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO company_locations(name,city,area,street) VALUES ('Warehouse','City','Area','Street') RETURNING id",
    );
    // Delivery and payment calls are controls or prerequisites for the scoped visit operations.
    const assign = (id: string, target: string) => api().patch('/api/v1/admin/orders/' + id + '/delivery-assignment')
      .auth(admin.accessToken, { type: 'bearer' }).send({ employeeId: target });
    const delivery = (id: string, action: string, body: object) =>
      api().patch('/api/v1/delivery/orders/' + id + '/' + action).auth(worker.accessToken, { type: 'bearer' }).send(body);
    const cash = { cashPaymentReceived: true, amount: '250.00', currency: 'SYP' };
    const [{ id: technician }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO technicians(employee_id,full_name) VALUES ($1,'Fixture technician') RETURNING id", [employee],
    );
    await seedDeliveryTasks(admin.id, customer.id, null, 'PHASE7B-TECH', 2, technician);
    const [{ id: techOrder }] = await dataSource.query<Array<{ id: string }>>("SELECT id FROM orders WHERE order_number = 'PHASE7B-TECH'");
    await assign(techOrder, employee).expect(200);
    const techPath = '/api/v1/technician/orders/' + techOrder + '/visit';
    const adminTechPath = '/api/v1/admin/orders/' + techOrder + '/technician-visit';
    const assignTech = (id: string, token = admin.accessToken) => api().patch(adminTechPath + '/assignment')
      .auth(token, { type: 'bearer' }).send({ technicianId: id });
    const completeVisit = (token: string, body: object) => api().post(techPath + '/completion')
      .auth(token, { type: 'bearer' }).send(body);
    expect(await dataSource.query('SELECT technician_id, assigned_by, status FROM technician_reservations WHERE order_id = $1',
      [techOrder])).toEqual([{ technician_id: null, assigned_by: null, status: 'PENDING' }]);
    const blocked = () => delivery(techOrder, 'dispatch', { companyLocationId }).expect(409)
      .expect(({ body }) => expect(body.error.message).toBe('TECHNICIAN_COMPLETION_UNAVAILABLE'));
    await blocked();
    await dataSource.query("UPDATE technician_reservations SET status = 'COMPLETED' WHERE order_id = $1", [techOrder]);
    await blocked();
    await dataSource.query("UPDATE technician_reservations SET status = 'PENDING' WHERE order_id = $1", [techOrder]);
    const [{ id: otherTechnician }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO technicians(employee_id,full_name) VALUES ($1,'Independent technician') RETURNING id", [different],
    );
    await assignTech(technician, customer.accessToken).expect(403);
    await assignTech(technician).expect(200);
    const frozenTerms = await dataSource.query('SELECT starts_at, ends_at, fee FROM technician_reservations WHERE order_id = $1', [techOrder]);
    await assignTech(otherTechnician).expect(200);
    expect(await dataSource.query('SELECT starts_at, ends_at, fee FROM technician_reservations WHERE order_id = $1',
      [techOrder])).toEqual(frozenTerms);
    expect(await dataSource.query(`
      SELECT DISTINCT t.assigned_employee_id FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id
      JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $1 AND t.task_type = 'DELIVERY_TO_CLIENT'
    `, [techOrder])).toEqual([{ assigned_employee_id: employee }]);
    await expect(dataSource.query(`
      UPDATE technician_assignment_history SET assigned_at = now()
      WHERE reservation_id IN (SELECT id FROM technician_reservations WHERE order_id = $1)
    `, [techOrder])).rejects.toThrow('append-only');
    await api().get(adminTechPath).auth(admin.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data.history).toMatchObject([
        { technicianId: technician, previousTechnicianId: null, assignedBy: admin.id },
        { technicianId: otherTechnician, previousTechnicianId: technician, assignedBy: admin.id },
      ]));
    await api().get(techPath).auth(worker.accessToken, { type: 'bearer' }).expect(404);
    await api().get(techPath).auth(other.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'CONFIRMED', address: { city: 'PHASE7B-TECH' } }));
    await completeVisit(worker.accessToken, { outcome: 'COMPLETED' }).expect(404);
    await completeVisit(other.accessToken, { outcome: 'COMPLETED', submittedAt: '2020-01-01' }).expect(400);
    await completeVisit(other.accessToken, { outcome: 'OTHER' }).expect(400);
    await dataSource.query(`UPDATE units SET shipment_status = 'RECEIVED', company_received_at = now(), company_received_by = $1
      WHERE id IN (SELECT i.unit_id FROM order_items i JOIN order_lines l ON l.id = i.order_line_id WHERE l.order_id = $2)`,
    [admin.id, techOrder]);
    await dataSource.query(`INSERT INTO payments(order_id,user_id,amount,payment_method)
      SELECT id,user_id,total_amount,'CASH' FROM orders WHERE id = $1`, [techOrder]);
    const [submitted, replay, concurrentDispatch] = await Promise.all([
      completeVisit(other.accessToken, { outcome: 'COMPLETED' }).expect(200),
      completeVisit(other.accessToken, { outcome: 'COMPLETED' }).expect(200),
      delivery(techOrder, 'dispatch', { companyLocationId }),
    ]);
    expect(submitted.body).toEqual(replay.body);
    expect(new Date(submitted.body.data.submittedAt).getTime()).toBeGreaterThan(Date.now() - 15000);
    await expect(dataSource.query("UPDATE technician_visit_evidence SET outcome = 'UNABLE_TO_COMPLETE' WHERE order_id = $1",
      [techOrder])).rejects.toThrow('append-only');
    await assignTech(technician).expect(409);
    if (concurrentDispatch.status !== 200) {
      expect(concurrentDispatch.status).toBe(409);
      expect(concurrentDispatch.body.error.message).toBe('TECHNICIAN_COMPLETION_UNAVAILABLE');
      await delivery(techOrder, 'dispatch', { companyLocationId }).expect(200);
    }
    await delivery(techOrder, 'handover', { ...cash, amount: '200.00' }).expect(200);
    expect(await dataSource.query('SELECT reservation_id FROM technician_fee_refunds WHERE order_id = $1', [techOrder])).toEqual([]);

    const makeVisit = async (label: string, method: 'CASH' | 'ONLINE_MOCK', start = '2031-02-20T10:00:00Z') => {
      await seedDeliveryTasks(admin.id, customer.id, null, label, 1, technician, 17, start);
      const [{ id, order_id: orderId }] = await dataSource.query<Array<{ id: string; order_id: string }>>(`
        INSERT INTO payments(order_id,user_id,amount,payment_method)
        SELECT id,user_id,total_amount,$2 FROM orders WHERE order_number = $1 RETURNING id, order_id
      `, [label, method]);
      return { paymentId: id, orderId };
    };
    const adminVisit = (id: string) => '/api/v1/admin/orders/' + id + '/technician-visit';
    const setTech = (id: string, target: string) => api().patch(adminVisit(id) + '/assignment')
      .auth(admin.accessToken, { type: 'bearer' }).send({ technicianId: target });
    const submit = (id: string, token: string, outcome: string) => api().post('/api/v1/technician/orders/' + id + '/visit/completion')
      .auth(token, { type: 'bearer' }).send({ outcome });
    const pay = (paymentId: string) => api().post('/api/v1/payments/' + paymentId + '/online-mock/confirm')
      .auth(customer.accessToken, { type: 'bearer' }).set('Idempotency-Key', 'phase8-' + paymentId);
    const cashRefund = (id: string, token = admin.accessToken, cashDisbursed = true) => api().post(adminVisit(id) + '/cash-refund')
      .auth(token, { type: 'bearer' }).send({ cashDisbursed });
    const [onlineA, onlineB, adjacent] = await Promise.all([
      makeVisit('PHASE8-ONLINE-A', 'ONLINE_MOCK'), makeVisit('PHASE8-ONLINE-B', 'ONLINE_MOCK'),
      makeVisit('PHASE8-ADJACENT', 'CASH', '2031-02-20T11:00:00Z'),
    ]);
    const [{ id: unlinked }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO technicians(full_name) VALUES ('Unlinked technician') RETURNING id",
    );
    await setTech(onlineA.orderId, unlinked).expect(409);
    const inactiveEmployee = await phase8AuditActor('Phase8 inactive employee', 'EMPLOYEE');
    const [{ id: linkedInactive }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO technicians(employee_id,full_name) VALUES ($1,'Technician with inactive employee') RETURNING id",
      [inactiveEmployee.employeeId],
    );
    await dataSource.query('UPDATE employees SET is_active = false WHERE id = $1', [inactiveEmployee.employeeId]);
    await setTech(onlineA.orderId, linkedInactive).expect(409)
      .expect(({ body }) => expect(body.error.message).toBe('TECHNICIAN_NOT_ELIGIBLE'));
    await dataSource.query('UPDATE technicians SET is_active = false WHERE id = $1', [technician]);
    await setTech(onlineA.orderId, technician).expect(409);
    await dataSource.query('UPDATE technicians SET is_active = true WHERE id = $1', [technician]);
    const overlap = await Promise.all([setTech(onlineA.orderId, technician), setTech(onlineB.orderId, technician)]);
    expect(overlap.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(overlap.find(({ status }) => status === 409)?.body.error.message).toBe('TECHNICIAN_WINDOW_CONFLICT');
    const [winner, loser] = overlap[0].status === 200 ? [onlineA, onlineB] : [onlineB, onlineA];
    await setTech(adjacent.orderId, technician).expect(200);
    const competingOutcome = await Promise.all([
      setTech(adjacent.orderId, otherTechnician), submit(adjacent.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE'),
    ]);
    expect(competingOutcome.map(({ status }) => status)).toEqual(
      competingOutcome[0].status === 200 ? [200, 404] : [409, 200],
    );
    if (competingOutcome[0].status === 200) {
      await submit(adjacent.orderId, other.accessToken, 'UNABLE_TO_COMPLETE').expect(200);
    }
    const pendingTech = competingOutcome[0].status === 200 ? otherTechnician : technician;
    const pendingActor = competingOutcome[0].status === 200 ? other : worker;
    const [retryWaiver, concurrentWaiver] = await Promise.all([
      submit(adjacent.orderId, pendingActor.accessToken, 'UNABLE_TO_COMPLETE').expect(200),
      submit(adjacent.orderId, pendingActor.accessToken, 'UNABLE_TO_COMPLETE').expect(200),
    ]);
    expect(concurrentWaiver.body).toEqual(retryWaiver.body);
    expect(retryWaiver.body.data.feeDecision).toMatchObject({ disposition: 'NO_REFUND_DUE', amount: '17.00' });
    await api().get('/api/v1/orders/' + adjacent.orderId).auth(customer.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({
        technicianVisit: { status: 'CANCELLED' },
        payment: { status: 'PENDING', amount: '117.00', amountDue: '100.00', paidAt: null },
      }));
    expect(await dataSource.query(`
      SELECT f.disposition, f.amount, f.actor_user_id, f.payment_id
      FROM technician_failed_fee_decisions f WHERE f.order_id = $1
    `, [adjacent.orderId])).toEqual([{ disposition: 'NO_REFUND_DUE', amount: '17.00',
      actor_user_id: pendingActor.id, payment_id: adjacent.paymentId }]);
    await expect(dataSource.query("UPDATE technician_failed_fee_decisions SET amount = 0 WHERE order_id = $1",
      [adjacent.orderId])).rejects.toThrow('append-only');
    await expect(dataSource.query("UPDATE technician_reservations SET status = 'CONFIRMED' WHERE order_id = $1",
      [adjacent.orderId])).rejects.toThrow('cannot be reopened');
    await setTech(adjacent.orderId, pendingTech).expect(409);
    await cashRefund(adjacent.orderId, worker.accessToken).expect(403);
    await cashRefund(adjacent.orderId, admin.accessToken, false).expect(400);
    await cashRefund(adjacent.orderId).expect(409)
      .expect(({ body }) => expect(body.error.message).toBe('NO_REFUND_DUE'));
    const { taskIds: waivedTasks } = (await assign(adjacent.orderId, employee).expect(200)).body.data as { taskIds: string[] };
    for (const action of ['dispatch', 'handover']) {
      await delivery(adjacent.orderId, action, action === 'dispatch' ? { companyLocationId } : cash).expect(409)
        .expect(({ body }) => expect(body.error.message).toBe('TECHNICIAN_COMPLETION_UNAVAILABLE'));
    }
    await expect(dataSource.query(`
      INSERT INTO cash_remittances (payment_id, employee_id, order_task_id, amount, received_at)
      VALUES ($1,$2,$3,117,clock_timestamp())
    `, [adjacent.paymentId, employee, waivedTasks[0]])).rejects.toThrow('waived technician fee');
    await expect(dataSource.query("UPDATE payments SET status = 'PAID', paid_at = now() WHERE id = $1",
      [adjacent.paymentId])).rejects.toThrow('waived technician fee');
    expect(await dataSource.query('SELECT reservation_id FROM technician_fee_refunds WHERE order_id = $1',
      [adjacent.orderId])).toEqual([]);
    const releasedCash = await makeVisit('PHASE8-RELEASED-CASH', 'CASH', '2031-02-20T11:00:00Z');
    await setTech(releasedCash.orderId, pendingTech).expect(200);

    await pay(winner.paymentId).expect(200);
    await assign(winner.orderId, employee).expect(200);
    await dataSource.query('ALTER TABLE technician_fee_refunds ADD CONSTRAINT phase8_refund_failure CHECK (false) NOT VALID');
    try {
      await submit(winner.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(500);
      expect(await dataSource.query('SELECT order_id FROM technician_visit_evidence WHERE order_id = $1',
        [winner.orderId])).toEqual([]);
      expect(await dataSource.query('SELECT status FROM technician_reservations WHERE order_id = $1',
        [winner.orderId])).toEqual([{ status: 'CONFIRMED' }]);
      await setTech(loser.orderId, technician).expect(409);
    } finally {
      await dataSource.query('ALTER TABLE technician_fee_refunds DROP CONSTRAINT phase8_refund_failure');
    }
    const failed = await Promise.all([
      submit(winner.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(200),
      submit(winner.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(200),
    ]);
    expect(failed[0].body).toEqual(failed[1].body);
    expect(failed[0].body.data.feeDecision).toMatchObject({ disposition: 'ONLINE_MOCK_REFUNDED', amount: '17.00' });
    expect(await dataSource.query('SELECT status FROM technician_reservations WHERE order_id = $1',
      [winner.orderId])).toEqual([{ status: 'CANCELLED' }]);
    await submit(winner.orderId, worker.accessToken, 'COMPLETED').expect(409);
    await setTech(winner.orderId, otherTechnician).expect(409);
    for (const action of ['dispatch', 'handover']) {
      await delivery(winner.orderId, action, action === 'dispatch' ? { companyLocationId } : {}).expect(409)
        .expect(({ body }) => expect(body.error.message).toBe('TECHNICIAN_COMPLETION_UNAVAILABLE'));
    }
    const assertRefund = async (order: typeof winner) => {
      expect(await dataSource.query(`
        SELECT r.amount, r.method, r.payment_id, r.refund_reference, p.status, p.amount AS original_amount
        FROM technician_fee_refunds r JOIN payments p ON p.id = r.payment_id WHERE r.order_id = $1
      `, [order.orderId])).toEqual([{ amount: '17.00', method: 'ONLINE_MOCK', payment_id: order.paymentId,
        refund_reference: expect.stringMatching(/^MOCK-REFUND-/), status: 'PAID', original_amount: '117.00' }]);
    };
    await assertRefund(winner);
    await cashRefund(winner.orderId).expect(409)
      .expect(({ body }) => expect(body.error).toMatchObject({ code: 'CONFLICT', message: 'CASH_REFUND_NOT_APPLICABLE' }));
    await setTech(loser.orderId, technician).expect(200);
    const pendingFailure = await submit(loser.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(200);
    expect(pendingFailure.body.data.feeDecision).toMatchObject({ disposition: 'ONLINE_MOCK_REFUND_PENDING', amount: '17.00' });
    expect(await dataSource.query('SELECT status FROM technician_reservations WHERE order_id = $1',
      [loser.orderId])).toEqual([{ status: 'CANCELLED' }]);
    const releasedMock = await makeVisit('PHASE8-RELEASED-MOCK', 'CASH');
    await setTech(releasedMock.orderId, technician).expect(200);
    await cashRefund(loser.orderId).expect(409)
      .expect(({ body }) => expect(body.error).toMatchObject({ code: 'CONFLICT', message: 'ORIGINAL_PAID_PAYMENT_REQUIRED' }));
    expect(await dataSource.query('SELECT reservation_id FROM technician_fee_refunds WHERE order_id = $1',
      [loser.orderId])).toEqual([]);
    await dataSource.query('ALTER TABLE technician_fee_refunds ADD CONSTRAINT phase8_pending_mock_failure CHECK (false) NOT VALID');
    try {
      await pay(loser.paymentId).expect(500);
      expect(await dataSource.query('SELECT status, paid_at FROM payments WHERE id = $1',
        [loser.paymentId])).toEqual([{ status: 'PENDING', paid_at: null }]);
      expect(await dataSource.query('SELECT amount FROM ledger_entries WHERE payment_id = $1',
        [loser.paymentId])).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE technician_fee_refunds DROP CONSTRAINT phase8_pending_mock_failure');
    }
    await pay(loser.paymentId).expect(200);
    await pay(loser.paymentId).expect(200);
    await assertRefund(loser);
    await submit(loser.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(200)
      .expect(({ body }) => expect(body).toEqual(pendingFailure.body));
    await api().get(adminVisit(loser.orderId)).auth(admin.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({
        status: 'CANCELLED', evidence: { outcome: 'UNABLE_TO_COMPLETE' },
        feeDecision: { disposition: 'ONLINE_MOCK_REFUND_PENDING' }, refund: { amount: '17.00', method: 'ONLINE_MOCK' },
      }));

    // Import prior collection evidence for the cash refund test. A failed new
    // technician order cannot collect cash through the normal handover route.
    const collected = await makeVisit('PHASE8-COLLECTED-CASH', 'CASH', '2031-02-20T13:00:00Z');
    const { taskIds } = (await assign(collected.orderId, employee).expect(200)).body.data as { taskIds: string[] };
    await dataSource.transaction(async (manager) => {
      await manager.query(`
        INSERT INTO cash_remittances (payment_id, employee_id, order_task_id, amount, received_at)
        VALUES ($1,$2,$3,117,clock_timestamp())
      `, [collected.paymentId, employee, taskIds[0]]);
      await manager.query(`
        INSERT INTO ledger_entries (order_id, payment_id, entry_type, amount, created_by)
        VALUES ($1,$2,'CHECKOUT_PAYMENT_COLLECTED',117,$3)
      `, [collected.orderId, collected.paymentId, worker.id]);
      await manager.query("UPDATE payments SET status = 'PAID', paid_at = now() WHERE id = $1", [collected.paymentId]);
    });
    await setTech(collected.orderId, technician).expect(200);
    await submit(collected.orderId, worker.accessToken, 'UNABLE_TO_COMPLETE').expect(200)
      .expect(({ body }) => expect(body.data.feeDecision).toMatchObject({ disposition: 'CASH_REFUND_PENDING', amount: '17.00' }));
    const releasedCollected = await makeVisit('PHASE8-RELEASED-COLLECTED', 'CASH', '2031-02-20T13:00:00Z');
    await setTech(releasedCollected.orderId, technician).expect(200);
    const collectionRows = () => dataSource.query(`
      SELECT p.status, p.amount, p.paid_at, r.amount AS remitted_amount, o.rental_total, o.insurance_total,
        o.delivery_fee, o.technician_fee, o.status AS order_status
      FROM payments p JOIN cash_remittances r ON r.payment_id = p.id JOIN orders o ON o.id = p.order_id
      WHERE p.id = $1
    `, [collected.paymentId]);
    const originalCollection = await collectionRows();
    const [cashFirst, cashReplay] = await Promise.all([
      cashRefund(collected.orderId).expect(200), cashRefund(collected.orderId).expect(200),
    ]);
    expect(cashFirst.body).toEqual(cashReplay.body);
    expect(cashFirst.body.data).toMatchObject({ amount: '17.00', method: 'CASH', refundReference: null });
    const cashResponse = createWorkingSwagger(app).paths[phase8Operations[2].path].post!.responses['200'];
    if (!cashResponse || '$ref' in cashResponse) throw new Error('Expected inline CASH refund schema');
    const cashValidator = addFormats(new Ajv2020({ strict: false }));
    expect(cashValidator.validate(cashResponse.content!['application/json'].schema!, cashFirst.body)).toBe(true);
    expect(await collectionRows()).toEqual(originalCollection);
    expect(await dataSource.query(`
      SELECT actor_user_id, amount, payment_id FROM technician_fee_refunds WHERE order_id = $1
    `, [collected.orderId])).toEqual([{ actor_user_id: admin.id, amount: '17.00', payment_id: collected.paymentId }]);

    const sameWindow = '2031-02-20T14:00:00Z';
    const [alreadyCompleted, cancelled, available] = await Promise.all([
      makeVisit('PHASE8-COMPLETED', 'CASH', sameWindow), makeVisit('PHASE8-CANCELLED', 'CASH', sameWindow),
      makeVisit('PHASE8-AVAILABLE', 'CASH', sameWindow),
    ]);
    await setTech(alreadyCompleted.orderId, technician).expect(200);
    await submit(alreadyCompleted.orderId, worker.accessToken, 'COMPLETED').expect(200);
    await setTech(cancelled.orderId, technician).expect(200);
    await dataSource.query("UPDATE technician_reservations SET status = 'CANCELLED' WHERE order_id = $1", [cancelled.orderId]);
    await setTech(available.orderId, technician).expect(200);
    const rollback = dataSource.createQueryRunner();
    try {
      await expect(new FailedTechnicianVisits1930000000000().down(rollback)).rejects.toThrow('while fee decisions exist');
      await expect(new TechnicianVisits1920000000000().down(rollback)).rejects.toThrow('while assignment, evidence or refund history exists');
    } finally {
      await rollback.release();
    }
  }, 30000);
  it('verifies Phase 7C custody and Phase 7D inspections, Phase 7E settlement and Phase 7F return with authorization and rollback', async () => {
    const [{ database }] = await dataSource.query<Array<{ database: string }>>('SELECT current_database() AS database');
    if (database !== testDatabase || !/^kanz_auth_e2e_[0-9]+_[0-9]+_test$/.test(database)) throw new Error('Disposable database required');
    const admin = await actor(49, 'ADMIN');
    const employee = await actor(50);
    const outsider = await actor(95);
    const customer = await actor(80);
    const profile = async (userId: string, employeeCode: string) => (await api().post('/api/v1/admin/employees')
      .auth(admin.accessToken, { type: 'bearer' }).send({ userId, employeeCode }).expect(201)).body.data.id as string;
    const employeeId = await profile(employee.id, 'PHASE7C-RETURN');
    const outsiderId = await profile(outsider.id, 'PHASE7C-OTHER');
    await seedDeliveryTasks(admin.id, customer.id, null, 'PHASE7C-RETURN', 2);
    await seedDeliveryTasks(admin.id, customer.id, null, 'PHASE7C-UNRELATED', 2);
    const returns = await dataSource.query<Array<{ id: string; orderId: string; unitId: string; itemId: string }>>(`
      SELECT t.id, o.id AS "orderId", i.unit_id AS "unitId", i.id AS "itemId" FROM order_tasks t
      JOIN order_items i ON i.id = t.order_item_id JOIN order_lines l ON l.id = i.order_line_id
      JOIN orders o ON o.id = l.order_id
      WHERE o.order_number = 'PHASE7C-RETURN' AND t.task_type = 'RETURN_PICKUP' ORDER BY t.id
    `);
    expect(returns).toHaveLength(2);
    const [item, missing] = returns;
    const { orderId } = item;
    const [{ unitId: foreignUnit }] = await dataSource.query<Array<{ unitId: string }>>(`
      SELECT i.unit_id AS "unitId" FROM order_items i JOIN order_lines l ON l.id = i.order_line_id
      JOIN orders o ON o.id = l.order_id WHERE o.order_number = 'PHASE7C-UNRELATED'
    `);
    const [{ id: companyLocationId }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO company_locations(name,city,area,street) VALUES ('Return fixture','City','Area','Street') RETURNING id",
    );
    const update = (taskId: string, action: string, body: object, token = employee.accessToken) =>
      api().patch('/api/v1/delivery/tasks/' + taskId + '/' + action).auth(token, { type: 'bearer' }).send(body);
    const assignReturn = (id: string, token = admin.accessToken) => api().patch('/api/v1/admin/orders/' + orderId + '/return-assignment')
      .auth(token, { type: 'bearer' }).send({ employeeId: id });
    const body = { unitId: item.unitId, companyLocationId };
    const pickup = { ...body, outcome: 'PICKED_UP', inspection: { conditionGrade: 'DAMAGED',
      damageFindings: ['Cracked grip'], missingComponents: ['Handle'], insuranceDecision: 'NOT_GOOD' } };
    await assignReturn(employeeId).expect(409);
    await api().patch('/api/v1/admin/orders/' + orderId + '/delivery-assignment').auth(admin.accessToken, { type: 'bearer' })
      .send({ employeeId }).expect(200);
    const inspection = (itemId: string, input: object, token = employee.accessToken) => api()
      .post('/api/v1/orders/' + orderId + '/items/' + itemId + '/condition-inspections')
      .auth(token, { type: 'bearer' }).send(input);
    const pre = { stage: 'PRE_DELIVERY', conditionGrade: 'GOOD' };
    const returned = { ...pre, stage: 'RETURN' };
    await inspection(item.itemId, pre).expect(409);
    await inspection(item.itemId, pre, outsider.accessToken).expect(403);
    await inspection(item.itemId, pre, admin.accessToken).expect(403);
    await inspection('00000000-0000-4000-8000-000000000001', pre).expect(404);
    await dataSource.query(`UPDATE units SET shipment_status = 'RECEIVED', company_received_at = now(), company_received_by = $1
      WHERE id = ANY($2::uuid[])`, [admin.id, returns.map(({ unitId }) => unitId)]);
    await dataSource.query(`INSERT INTO payments(order_id,user_id,amount,payment_method)
      SELECT id,user_id,total_amount,'ONLINE_MOCK' FROM orders WHERE id = $1`, [orderId]);
    const outbound = (action: string, input: object) => api().patch('/api/v1/delivery/orders/' + orderId + '/' + action)
      .auth(employee.accessToken, { type: 'bearer' }).send(input);
    await inspection(item.itemId, { ...pre, damageFindings: ['Scratch'] }).expect(400);
    await inspection(item.itemId, { ...pre, conditionGrade: 'DAMAGED', damageFindings: ['  '] }).expect(400);
    await inspection(item.itemId, { ...pre, conditionGrade: 'MISSING' }).expect(400);
    await inspection(item.itemId, { ...pre, evidenceIds: ['invalid'] }).expect(400);
    await dataSource.query(`ALTER TABLE condition_reports ADD CONSTRAINT phase7d_injected_failure
      CHECK (order_item_id <> '${item.itemId}'::uuid)`);
    try {
      await inspection(item.itemId, pre).expect(500);
      expect(await dataSource.query('SELECT id FROM condition_reports WHERE order_item_id = $1', [item.itemId])).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE condition_reports DROP CONSTRAINT phase7d_injected_failure');
    }
    const baseline = await Promise.all([inspection(item.itemId, pre), inspection(item.itemId, pre)]);
    expect(baseline.map(({ status }) => status).sort()).toEqual([201, 409]);
    const preId = (baseline.find((result) => result.status === 201)?.body.data.id) as string;
    await api().get('/api/v1/condition-inspections/' + preId).auth(outsider.accessToken, { type: 'bearer' }).expect(404);
    const [{ id: mediaId }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO media (uploaded_by,file_url,mime_type,file_size) VALUES ($1,'https://private.invalid/fixture','image/png',42) RETURNING id",
      [employee.id],
    );
    await dataSource.query('INSERT INTO condition_report_media(report_id,media_id) VALUES ($1,$2)', [preId, mediaId]);
    await api().get('/api/v1/condition-inspections/' + preId).auth(admin.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => {
        expect(body.data.evidence).toEqual([{ id: mediaId, mimeType: 'image/png', fileSize: '42',
          uploadedBy: employee.id, createdAt: expect.any(String) }]);
      });
    const paths = createWorkingSwagger(app).paths;
    expect(paths['/api/v1/orders/{orderId}/items/{orderItemId}/condition-inspections']?.post?.responses['201']).toBeDefined();
    expect(paths['/api/v1/condition-inspections/{inspectionId}']?.get?.responses['200']).toBeDefined();
    await outbound('dispatch', { companyLocationId }).expect(200);
    await inspection(missing.itemId, pre).expect(409);
    await outbound('handover', {}).expect(200);
    await assignReturn(employeeId, employee.accessToken).expect(403);
    await dataSource.query('UPDATE employees SET is_active = false WHERE id = $1', [outsiderId]);
    await assignReturn(outsiderId).expect(409);
    await dataSource.query('UPDATE employees SET is_active = true WHERE id = $1', [outsiderId]);
    const assignments = await Promise.all([assignReturn(employeeId), assignReturn(outsiderId)]);
    expect(assignments.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(assignments.filter(({ status }) => status === 409)).toHaveLength(1);
    const winner = assignments[0].status === 200 ? employee : outsider;
    const loser = assignments[0].status === 200 ? outsider : employee;
    const winnerId = assignments[0].status === 200 ? employeeId : outsiderId;
    const assigned = () => dataSource.query('SELECT assigned_employee_id, assigned_by, assigned_at FROM order_tasks WHERE id = ANY($1::uuid[]) ORDER BY id',
      [returns.map(({ id }) => id)]);
    const assignmentEvidence = await assigned();
    expect(assignmentEvidence).toEqual(Array.from({ length: 2 }, () => ({
      assigned_employee_id: winnerId, assigned_by: admin.id, assigned_at: expect.any(Date),
    })));
    await assignReturn(winnerId).expect(200);
    expect(await assigned()).toEqual(assignmentEvidence);
    await update(item.id, 'return-pickup', pickup, loser.accessToken).expect(403);
    const receipt = (id: string, input: object, token = winner.accessToken) => update(id, 'company-arrival', input, token);
    await receipt(item.id, body, admin.accessToken).expect(403);
    await receipt(item.id, body, loser.accessToken).expect(403);
    await dataSource.query('UPDATE employees SET is_active = false WHERE id = $1', [winnerId]);
    await update(item.id, 'return-pickup', pickup, winner.accessToken).expect(403);
    await dataSource.query('UPDATE employees SET is_active = true WHERE id = $1', [winnerId]);
    const [{ phone_verified_at: verification }] = await dataSource.query<Array<{ phone_verified_at: Date }>>(
      'SELECT phone_verified_at FROM users WHERE id = $1', [winner.id]);
    await dataSource.query('UPDATE users SET phone_verified_at = NULL WHERE id = $1', [winner.id]);
    await update(item.id, 'return-pickup', pickup, winner.accessToken).expect(401);
    await dataSource.query('UPDATE users SET phone_verified_at = $1 WHERE id = $2', [verification, winner.id]);
    await receipt(item.id, body).expect(409);
    const unknown = '00000000-0000-4000-8000-000000000001';
    await update(item.id, 'return-pickup', { ...pickup, unitId: unknown }, winner.accessToken).expect(409);
    await update(item.id, 'return-pickup', { ...pickup, unitId: foreignUnit }, winner.accessToken).expect(409);
    await update(item.id, 'return-pickup', { ...pickup, companyLocationId: unknown }, winner.accessToken).expect(409);
    await update(item.id, 'return-pickup', { ...body, outcome: 'PICKED_UP' }, winner.accessToken).expect(400);
    await update(item.id, 'return-pickup', { ...pickup, inspection: { conditionGrade: 'GOOD' } }, winner.accessToken).expect(400);
    await update(item.id, 'return-pickup', { ...pickup, inspection: { conditionGrade: 'GOOD', insuranceDecision: 'INVALID' } }, winner.accessToken).expect(400);
    await update(item.id, 'return-pickup', { ...pickup, inspection: { ...pickup.inspection, conditionGrade: 'GOOD' } }, winner.accessToken).expect(400);
    expect(await dataSource.query('SELECT task_id FROM return_unit_events WHERE task_id = $1', [item.id])).toEqual([]);
    const pickupResults = await Promise.all([update(item.id, 'return-pickup', pickup, winner.accessToken), update(item.id, 'return-pickup', pickup, winner.accessToken)]);
    expect(pickupResults.map(({ status }) => status).sort()).toEqual([200, 409]);
    await update(missing.id, 'return-pickup', { ...pickup, unitId: missing.unitId, outcome: 'MISSING' }, winner.accessToken).expect(400);
    await update(missing.id, 'return-pickup', { ...body, unitId: missing.unitId, outcome: 'MISSING' }, winner.accessToken).expect(200);
    await inspection(item.itemId, returned, winner.accessToken).expect(400);
    await receipt(missing.id, { ...body, unitId: missing.unitId }).expect(409);
    await receipt(item.id, { ...body, companyLocationId: unknown }).expect(409);
    const [{ id: wrongLocation }] = await dataSource.query<Array<{ id: string }>>(
      "INSERT INTO company_locations(name,city,area,street) VALUES ('Other return fixture','City','Area','Street') RETURNING id",
    );
    await receipt(item.id, { ...body, companyLocationId: wrongLocation }).expect(409);
    await dataSource.query(`ALTER TABLE return_unit_events ADD CONSTRAINT phase7c_injected_failure
      CHECK (task_id <> '${item.id}'::uuid OR event_type <> 'EMPLOYEE_RECEIVED')`);
    try {
      await receipt(item.id, body).expect(500);
      expect(await dataSource.query('SELECT status, completed_at FROM order_tasks WHERE id = $1', [item.id]))
        .toEqual([{ status: 'IN_PROGRESS', completed_at: null }]);
      expect(await dataSource.query("SELECT task_id FROM return_unit_events WHERE order_id = $1 AND event_type = 'EMPLOYEE_RECEIVED'", [orderId]))
        .toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE return_unit_events DROP CONSTRAINT phase7c_injected_failure');
    }
    await dataSource.query(`ALTER TABLE order_tasks ADD CONSTRAINT phase7c_completion_failure
      CHECK (id <> '${item.id}'::uuid OR status <> 'COMPLETED')`);
    try {
      await receipt(item.id, body).expect(500);
      expect(await dataSource.query("SELECT task_id FROM return_unit_events WHERE task_id = $1 AND event_type = 'EMPLOYEE_RECEIVED'", [item.id]))
        .toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE order_tasks DROP CONSTRAINT phase7c_completion_failure');
    }
    const receipts = await Promise.all([receipt(item.id, body), receipt(item.id, body)]);
    expect(receipts.map(({ status }) => status).sort()).toEqual([200, 409]);
    const reports = await dataSource.query(`SELECT pickup_task_id, actor_user_id, condition_grade, insurance_decision,
      missing_components, id FROM condition_reports WHERE order_item_id = $1 AND stage = 'RETURN'`, [item.itemId]);
    expect(reports).toEqual([{ pickup_task_id: item.id, actor_user_id: winner.id, condition_grade: 'DAMAGED',
      insurance_decision: 'NOT_GOOD', missing_components: ['Handle'], id: expect.any(String) }]);
    const [scanned] = reports;
    await api().get('/api/v1/orders/' + orderId + '/condition-inspections').auth(admin.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => expect(body.data.map((record: { stage: string }) => record.stage)).toEqual(['PRE_DELIVERY', 'RETURN']));
    await expect(dataSource.query('UPDATE condition_reports SET insurance_decision = $1 WHERE id = $2', ['GOOD', scanned.id]))
      .rejects.toThrow('append-only');
    const evidence = await dataSource.query("SELECT task_id,unit_id,employee_id,company_location_id,actor_user_id,inspection_id,occurred_at FROM return_unit_events WHERE order_id = $1 AND event_type = 'EMPLOYEE_RECEIVED'", [orderId]);
    expect(evidence).toEqual([{ task_id: item.id, unit_id: item.unitId, employee_id: winnerId,
      company_location_id: companyLocationId, actor_user_id: winner.id, inspection_id: scanned.id, occurred_at: expect.any(Date) }]);
    expect(await dataSource.query('SELECT status FROM orders WHERE id = $1', [orderId])).toEqual([{ status: 'RECEIVED' }]);
    expect(await dataSource.query('SELECT status FROM order_tasks WHERE id = $1', [missing.id])).toEqual([{ status: 'ASSIGNED' }]);
    expect(await dataSource.query('SELECT status FROM payments WHERE order_id = $1', [orderId])).toEqual([{ status: 'PENDING' }]);
    expect(await dataSource.query('SELECT id FROM ledger_entries WHERE order_id = $1', [orderId])).toEqual([]);
    expect(await dataSource.query("SELECT from_status, to_status FROM order_status_history WHERE order_id = $1 AND reason LIKE 'EMPLOYEE_RECEIVED %'", [orderId]))
      .toEqual([{ from_status: 'RECEIVED', to_status: 'RECEIVED' }]);
    await expect(dataSource.query('DELETE FROM return_unit_events WHERE task_id = $1', [item.id])).rejects.toThrow('append-only');

    const ordinary = await dataSource.query<Array<{ taskId: string; orderId: string; itemId: string; unitId: string }>>(`
      SELECT t.id AS "taskId", o.id AS "orderId", i.id AS "itemId", i.unit_id AS "unitId"
      FROM orders o JOIN order_lines l ON l.order_id = o.id JOIN order_items i ON i.order_line_id = l.id
      JOIN order_tasks t ON t.order_item_id = i.id AND t.task_type = 'RETURN_PICKUP'
      WHERE o.order_number = 'PHASE7C-UNRELATED' ORDER BY t.id
    `);
    expect(ordinary).toHaveLength(2);
    const ordinaryId = ordinary[0].orderId;
    const adminOrder = (action: string) => api().patch('/api/v1/admin/orders/' + ordinaryId + '/' + action)
      .auth(admin.accessToken, { type: 'bearer' }).send({ employeeId });
    const employeeOrder = (action: string, input: object) => api().patch('/api/v1/delivery/orders/' + ordinaryId + '/' + action)
      .auth(employee.accessToken, { type: 'bearer' }).send(input);
    const [[grant]] = await dataSource.query<[Array<{ role_id: string; permission_id: string }>, number]>(`
      DELETE FROM role_permissions rp USING roles r, permissions p
      WHERE rp.role_id = r.id AND rp.permission_id = p.id AND r.name = 'EMPLOYEE' AND p.name = 'employee.task.update'
      RETURNING rp.role_id, rp.permission_id
    `);
    try {
      await adminOrder('delivery-assignment').expect(409);
    } finally {
      await dataSource.query('INSERT INTO role_permissions(role_id,permission_id) VALUES ($1,$2)',
        [grant.role_id, grant.permission_id]);
    }
    await adminOrder('delivery-assignment').expect(200);
    await employeeOrder('dispatch', { companyLocationId }).expect(409);
    await dataSource.query(`UPDATE units SET shipment_status = 'RECEIVED', company_received_at = now(), company_received_by = $1
      WHERE id = ANY($2::uuid[])`, [admin.id, ordinary.map(({ unitId }) => unitId)]);
    const [{ id: paidPayment }] = await dataSource.query<Array<{ id: string }>>(`INSERT INTO payments(order_id,user_id,amount,payment_method)
      SELECT id,user_id,total_amount,'ONLINE_MOCK' FROM orders WHERE id = $1 RETURNING id`, [ordinaryId]);
    await api().post('/api/v1/payments/' + paidPayment + '/online-mock/confirm')
      .auth(customer.accessToken, { type: 'bearer' }).set('Idempotency-Key', 'phase7e-payment').expect(200);
    for (const { itemId } of ordinary) {
      await api().post('/api/v1/orders/' + ordinaryId + '/items/' + itemId + '/condition-inspections')
        .auth(employee.accessToken, { type: 'bearer' }).send(pre).expect(201);
    }
    await employeeOrder('dispatch', { companyLocationId }).expect(200);
    await employeeOrder('handover', {}).expect(200);
    await adminOrder('return-assignment').expect(200);
    await expect(dataSource.query(`INSERT INTO return_unit_events
      (task_id,event_type,order_id,unit_id,employee_id,company_location_id,actor_user_id)
      VALUES ($1,'PICKED_UP',$2,$3,$4,$5,$6)`,
    [ordinary[0].taskId, ordinaryId, ordinary[0].unitId, employeeId, companyLocationId, employee.id]))
      .rejects.toThrow('initial inspection and explicit decision are required');
    await expect(dataSource.query("UPDATE order_tasks SET status = 'COMPLETED' WHERE id = $1", [ordinary[0].taskId]))
      .rejects.toThrow('matching company custody evidence is required');
    await api().patch('/api/v1/admin/delivery/tasks/' + ordinary[0].taskId + '/company-custody')
      .auth(admin.accessToken, { type: 'bearer' }).send({ unitId: ordinary[0].unitId, companyLocationId }).expect(404);
    for (const [index, { taskId, unitId }] of ordinary.entries()) {
      await update(taskId, 'return-pickup', { unitId, companyLocationId, outcome: 'PICKED_UP',
        inspection: { conditionGrade: 'GOOD', insuranceDecision: index === 0 ? 'GOOD' : 'NOT_GOOD' } }).expect(200);
      await update(taskId, 'company-arrival', { unitId, companyLocationId }).expect(200);
    }
    expect(await dataSource.query("SELECT status FROM order_tasks WHERE id = ANY($1::uuid[])", [ordinary.map(({ taskId }) => taskId)]))
      .toEqual([{ status: 'COMPLETED' }, { status: 'COMPLETED' }]);
    expect(await dataSource.query("SELECT count(*)::int AS count FROM return_unit_events WHERE order_id = $1 AND event_type = 'EMPLOYEE_RECEIVED'", [ordinaryId]))
      .toEqual([{ count: 2 }]);
    expect(await dataSource.query('SELECT status, total_amount FROM orders WHERE id = $1', [ordinaryId]))
      .toEqual([{ status: 'QUALITY_CHECKED', total_amount: '250.00' }]);
    expect(await dataSource.query("SELECT to_status FROM order_status_history WHERE order_id = $1 ORDER BY created_at, id", [ordinaryId]))
      .toEqual(['ASSIGNED', 'SENT', 'RECEIVED', 'RECEIVED', 'RECEIVED', 'RECEIVED', 'RETURNED', 'QUALITY_CHECKED', 'QUALITY_CHECKED'].map((to_status) => ({ to_status })));
    const settlementReports = await dataSource.query<Array<{ id: string; order_item_id: string; insurance_decision: string }>>(
      "SELECT id,order_item_id,insurance_decision FROM condition_reports WHERE stage = 'RETURN' AND order_item_id = ANY($1::uuid[])",
      [ordinary.map(({ itemId }) => itemId)],
    );
    const good = settlementReports.find(({ insurance_decision }) => insurance_decision === 'GOOD')!;
    const retained = settlementReports.find(({ insurance_decision }) => insurance_decision === 'NOT_GOOD')!;
    const settle = (itemId: string, input: object, key: string, token = employee.accessToken) => api()
      .post('/api/v1/orders/' + ordinaryId + '/items/' + itemId + '/insurance/settle')
      .auth(token, { type: 'bearer' }).set('Idempotency-Key', key).send(input);
    const refund = { conditionReportId: good.id };
    await settle(good.order_item_id, refund, 'phase7e-refund', outsider.accessToken).expect(403);
    await settle(good.order_item_id, { ...refund, conditionReportId: retained.id }, 'phase7e-refund').expect(409);
    await settle(good.order_item_id, { ...refund, refundMethod: 'CASH' }, 'phase7e-refund').expect(400);
    await settle(good.order_item_id, { ...refund, refundMethod: 'ONLINE_MOCK' }, 'phase7e-refund').expect(400);
    const [{ transaction_reference: originalReference }] = await dataSource.query<Array<{ transaction_reference: string }>>(
      'SELECT transaction_reference FROM payments WHERE id = $1', [paidPayment]);
    await dataSource.query('UPDATE payments SET transaction_reference = NULL WHERE id = $1', [paidPayment]);
    try {
      await settle(good.order_item_id, refund, 'phase7e-refund').expect(409)
        .expect(({ body }) => expect(body.error.message).toBe('MOCK_REFUND_CONFIRMATION_FAILED'));
      expect(await dataSource.query('SELECT id FROM insurance_settlements WHERE order_item_id = $1', [good.order_item_id])).toEqual([]);
    } finally {
      await dataSource.query('UPDATE payments SET transaction_reference = $1 WHERE id = $2', [originalReference, paidPayment]);
    }
    await dataSource.query(`ALTER TABLE ledger_entries ADD CONSTRAINT phase7e_injected_failure
      CHECK (order_item_id IS DISTINCT FROM '${good.order_item_id}'::uuid OR entry_type <> 'INSURANCE_REFUNDED')`);
    try {
      await settle(good.order_item_id, refund, 'phase7e-refund').expect(500);
      expect(await dataSource.query('SELECT id FROM insurance_settlements WHERE order_item_id = $1', [good.order_item_id])).toEqual([]);
    } finally {
      await dataSource.query('ALTER TABLE ledger_entries DROP CONSTRAINT phase7e_injected_failure');
    }
    const [refunded, replay] = await Promise.all([settle(good.order_item_id, refund, 'phase7e-refund').expect(200),
      settle(good.order_item_id, refund, 'phase7e-refund').expect(200)]);
    expect(refunded.body.data).toMatchObject({ decision: 'GOOD', amount: '25.00', currency: 'SYP',
      refundMethod: 'ONLINE_MOCK', refundReference: expect.stringMatching(/^MOCK-REFUND-/) });
    expect(replay.body).toEqual(refunded.body);
    const legacyRefundHash = createHash('sha256').update(JSON.stringify([
      'insurance-settlement', ordinaryId, good.order_item_id, good.id, 'ONLINE_MOCK', undefined,
    ])).digest('hex');
    await dataSource.query(`UPDATE idempotency_keys SET request_hash = $1
      WHERE actor_user_id = $2 AND idempotency_key = 'phase7e-refund'`, [legacyRefundHash, employee.id]);
    await settle(good.order_item_id, refund, 'phase7e-refund').expect(200)
      .expect(({ body }) => expect(body).toEqual(refunded.body));
    await settle(good.order_item_id, refund, 'phase7e-duplicate').expect(409);
    await settle(retained.order_item_id, { conditionReportId: retained.id }, 'phase7e-retention').expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ decision: 'NOT_GOOD', amount: '25.00', refundMethod: null }));
    expect(await dataSource.query("SELECT entry_type, amount FROM ledger_entries WHERE order_id = $1 AND insurance_settlement_id IS NOT NULL ORDER BY entry_type", [ordinaryId]))
      .toEqual([{ entry_type: 'INSURANCE_REFUNDED', amount: '25.00' }, { entry_type: 'INSURANCE_RETAINED', amount: '25.00' }]);
    await api().patch('/api/v1/admin/orders/' + orderId + '/returned').auth(admin.accessToken, { type: 'bearer' }).expect(404);
    await expect(dataSource.query("UPDATE orders SET status = 'RETURNED' WHERE id = $1", [orderId]))
      .rejects.toThrow('ORDER_AUTOMATIC_LIFECYCLE');
    expect(await dataSource.query("SELECT changed_by FROM order_status_history WHERE order_id = $1 AND to_status = 'CLOSED'",
      [ordinaryId])).toEqual([{ changed_by: null }]);
    await api().get('/api/v1/orders/' + ordinaryId).auth(customer.accessToken, { type: 'bearer' }).expect(200)
      .expect(({ body }) => {
        expect(body.data.status).toBe('CLOSED');
        expect(body.data.payment.status).toBe('PAID');
        expect(body.data.lines.flatMap((line: { items: unknown[] }) => line.items)).toEqual(expect.arrayContaining([
          expect.objectContaining({ returnTaskStatus: 'COMPLETED', returnInspectionRecorded: true,
            settlement: expect.objectContaining({ decision: 'GOOD', amount: '25.00' }) }),
          expect.objectContaining({ returnTaskStatus: 'COMPLETED', returnInspectionRecorded: true,
            settlement: expect.objectContaining({ decision: 'NOT_GOOD', amount: '25.00' }) }),
        ]));
      });
    await api().get('/api/v1/orders/' + ordinaryId).auth(outsider.accessToken, { type: 'bearer' }).expect(404);
    const runtimePaths = createWorkingSwagger(app).paths;
    for (const operation of phaseApiOperations) {
      const [method, path] = operation.split(' ') as ['get' | 'post' | 'patch' | 'delete', string];
      expect(runtimePaths['/api/v1' + path]?.[method]).toBeDefined();
    }
    expect(runtimePaths['/api/v1/admin/delivery/tasks/{taskId}/company-custody']).toBeUndefined();
    expect(runtimePaths['/api/v1/orders/{orderId}/items/{orderItemId}/insurance/settle']?.post?.responses['200']).toBeDefined();
    expect(runtimePaths['/api/v1/admin/orders/{orderId}/returned']).toBeUndefined();
  }, 30000);
  it('preserves assigned task relationships and removes employee-only access on deactivation', async () => {
    const admin = await actor(68, 'ADMIN');
    const worker = await actor(69);
    const path = '/api/v1/admin/employees';
    const employeeId = (await api().post(path).auth(admin.accessToken, { type: 'bearer' })
      .send({ userId: worker.id, employeeCode: 'TASK-HISTORY', jobTitle: 'DELIVERY' })
      .expect(201)).body.data.id as string;
    const tasks = await seedDeliveryTasks(admin.id, worker.id, employeeId, 'PHASE4-FIXTURE', 1);
    expect(tasks).toHaveLength(2);
    await expect(dataSource.query(
      "UPDATE orders SET status = 'CLOSED' WHERE order_number = 'PHASE4-FIXTURE'",
    )).rejects.toThrow('ORDER_AUTOMATIC_LIFECYCLE');
    const assigned = () => api().get(`/api/v1/test/employee-tasks/${tasks[0].id}`)
      .auth(worker.accessToken, { type: 'bearer' });
    await assigned().expect(200);
    await api().delete(`${path}/${employeeId}`).auth(admin.accessToken, { type: 'bearer' }).expect(204);
    await assigned().expect(403);
    await me(worker.accessToken).expect(200);
    expect(await dataSource.query(
      'SELECT count(*)::int AS count FROM order_tasks WHERE assigned_employee_id = $1', [employeeId],
    )).toEqual([{ count: 2 }]);
  });

  it('removes Provider activation while keeping existing Provider ownership visible only to its owner', async () => {
    const owner = await actor(91);
    const other = await actor(92);
    await dataSource.query(
      "UPDATE users SET business_name = 'Existing Provider' WHERE id = $1", [owner.id],
    );
    await api().post('/api/v1/providers/profile').auth(owner.accessToken, { type: 'bearer' })
      .send({ businessName: 'Retired workflow' }).expect(404);
    await me(owner.accessToken).expect(200).expect(({ body }) => expect(body.data.provider).toEqual({ userId: owner.id }));
    await me(other.accessToken).expect(200).expect(({ body }) => expect(body.data.provider).toBeNull());
  });

  it('scopes logout to the supplied owned family, including a rotated ancestor', async () => {
    const owner = await actor(93);
    const other = await actor(94);
    const independent = (await login(owner.phone).expect(201)).body.data.refreshToken as string;
    await logout(owner.accessToken).expect(201);
    await logout(owner.accessToken, 'invalid-token').expect(400);
    await logout(owner.accessToken, other.refreshToken).expect(201);
    await rotate(other.refreshToken).expect(201);
    const current = (await rotate(owner.refreshToken).expect(201)).body.data.refreshToken as string;
    await logout(owner.accessToken, owner.refreshToken).expect(201);
    await logout(owner.accessToken, current).expect(201);
    await rotate(current).expect(401);
    await rotate(independent).expect(201);
    await me(owner.accessToken).expect(200);
  });

  it('commits one registration on concurrent duplicate phones and normalizes the phone input', async () => {
    const phone = `${phonePrefix}71`;
    const send = (value: string) => api().post('/api/v1/auth/register').send({
      phone: value, fullName: 'Concurrent Registration', password, passwordConfirmation: password,
    });
    const results = await Promise.all([send(phone), send(` ${phone} `)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ status }) => status === 409)?.body.error.code).toBe('PHONE_ALREADY_REGISTERED');
    expect(await dataSource.query(`
      SELECT count(*)::int AS count FROM users u JOIN user_roles ur ON ur.user_id = u.id
      JOIN roles r ON r.id = ur.role_id WHERE u.phone = $1 AND r.name = 'CLIENT'`, [phone]))
      .toEqual([{ count: 1 }]);
    expect(sentOtps.has(phone)).toBe(true);
  });

  it('rolls registration back when CLIENT assignment fails', async () => {
    const phone = `${phonePrefix}72`;
    await dataSource.query(`
      CREATE FUNCTION reject_test_role() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Test role assignment failure'; END;
      $$;
      CREATE TRIGGER reject_test_role BEFORE INSERT ON user_roles FOR EACH ROW EXECUTE FUNCTION reject_test_role()
    `);
    try {
      await api().post('/api/v1/auth/register').send({
        phone, fullName: 'Rollback Registration', password, passwordConfirmation: password,
      }).expect(500);
      expect(await dataSource.query('SELECT id FROM users WHERE phone = $1', [phone])).toEqual([]);
      expect(sentOtps.has(phone)).toBe(false);
    } finally {
      await dataSource.query('DROP TRIGGER reject_test_role ON user_roles');
      await dataSource.query('DROP FUNCTION reject_test_role()');
    }
    await register(phone);
  });

  it('rolls back failed OTP delivery, allows resend and serializes concurrent replacement', async () => {
    const phone = `${phonePrefix}73`;
    deliveryFailures.add(phone);
    try {
      await api().post('/api/v1/auth/register').send({
        phone, fullName: 'Failed Delivery', password, passwordConfirmation: password,
      }).expect(503);
      expect(await dataSource.query('SELECT id FROM otp_challenges WHERE phone = $1', [phone])).toEqual([]);
    } finally {
      deliveryFailures.delete(phone);
    }
    const resend = () => api().post('/api/v1/auth/resend-otp').send({ phone, purpose: 'REGISTER' }).expect(201);
    await resend();
    await dataSource.query("UPDATE otp_challenges SET created_at = now() - interval '70 seconds' WHERE phone = $1", [phone]);
    const responses = await Promise.all([resend(), resend()]);
    expect(responses.map(({ body }) => body.data.message).sort())
      .toEqual(['OTP resend cooldown active', 'OTP sent successfully']);
    expect(deliveryCounts.get(phone)).toBe(2);
    expect(await dataSource.query('SELECT count(*)::int AS count FROM otp_challenges WHERE phone = $1 AND consumed_at IS NULL', [phone]))
      .toEqual([{ count: 1 }]);
    await verifyRegistration(phone).expect(201);
  });

  it('shares recovery counters and responses across known and unknown accounts', async () => {
    const known = await actor(74);
    const unknown = `${phonePrefix}75`;
    const forgot = (phone: string) => api().post('/api/v1/auth/forgot-password').send({ phone });
    const resend = (phone: string) => api().post('/api/v1/auth/resend-otp').send({ phone, purpose: 'PASSWORD_RESET' });
    const first = await Promise.all([forgot(known.phone).expect(201), forgot(unknown).expect(201)]);
    expect(first[0].body).toEqual(first[1].body);
    for (const phone of [known.phone, unknown]) {
      await Promise.all(Array.from({ length: 4 }, () => resend(phone).expect(201)));
      await forgot(` ${phone} `).expect(429);
    }
  });

  it('serializes address defaults and rolls back clearing the old default on failure', async () => {
    const owner = await actor(76);
    const other = await actor(77);
    const path = '/api/v1/account/addresses';
    const create = (label: string) => api().post(path).auth(owner.accessToken, { type: 'bearer' })
      .send({ city: 'Damascus', area: 'Central', label, isDefault: true });
    const results = await Promise.all([create('First').expect(201), create('Second').expect(201)]);
    const ids = results.map(({ body }) => body.data.id as string);
    const setDefault = (id: string) => api().patch(`${path}/${id}`)
      .auth(owner.accessToken, { type: 'bearer' }).send({ isDefault: true, label: null }).expect(200);
    await Promise.all(ids.map(setDefault));
    const defaults = () => dataSource.query('SELECT id FROM addresses WHERE user_id = $1 AND is_default', [owner.id]) as Promise<{ id: string }[]>;
    const before = await defaults();
    expect(before).toHaveLength(1);
    await dataSource.query("ALTER TABLE addresses ADD CONSTRAINT test_reject_label CHECK (label IS DISTINCT FROM 'Rejected')");
    try {
      await create('Rejected').expect(500);
      expect(await defaults()).toEqual(before);
    } finally {
      await dataSource.query('ALTER TABLE addresses DROP CONSTRAINT test_reject_label');
    }
    const target = `${path}/${before[0].id}`;
    await api().patch(target).auth(other.accessToken, { type: 'bearer' }).send({ isDefault: false }).expect(403);
    await api().delete(target).auth(other.accessToken, { type: 'bearer' }).expect(403);
    await api().patch(target).auth(owner.accessToken, { type: 'bearer' }).send({ city: null }).expect(400);
    await api().patch(`${path}/bad-id`).auth(owner.accessToken, { type: 'bearer' }).send({}).expect(400);
    await api().patch(target).auth(owner.accessToken, { type: 'bearer' }).send({ isDefault: false }).expect(200);
    expect(await defaults()).toEqual([]);
    await setDefault(before[0].id);
    await api().delete(target).auth(owner.accessToken, { type: 'bearer' }).expect(200);
    expect(await defaults()).toEqual([]);
  });

  it('rejects malformed credentials and overlong new passwords at the HTTP boundary', async () => {
    const phone = `${phonePrefix}78`;
    const tooManyBytes = 'é'.repeat(37);
    await api().post('/api/v1/auth/register').send({
      phone, fullName: 'Invalid Password', password: tooManyBytes, passwordConfirmation: tooManyBytes,
    }).expect(400);
    await login(phone, '').expect(400);
    await rotate('x'.repeat(63)).expect(400);
    await reset('123456').expect(400);
  });

  it('upgrades populated Phase 2 data and enforces both new uniqueness rules', async () => {
    const upgradeDatabase = testDatabase + '_upgrade';
    const admin = new Client({
      host: dbHost, port: dbPort, user: dbUser, password: dbPassword, database: adminDatabase,
    });
    await admin.connect();
    let created = false;
    let upgrade: DataSource | undefined;
    try {
      await admin.query(`CREATE DATABASE "${upgradeDatabase}"`);
      created = true;
      if (dataSource.options.type !== 'postgres') throw new Error('Expected PostgreSQL');
      const options = {
        ...dataSource.options,
        database: upgradeDatabase,
        migrations: Object.values(AppDataSource.options.migrations ?? {}).slice(0, 7),
      };
      upgrade = new DataSource({ ...options, migrations: Object.values(AppDataSource.options.migrations ?? {}).slice(0, 5) });
      await upgrade.initialize();
      await upgrade.runMigrations();
      const [{ id }] = await upgrade.query(
        "INSERT INTO users (phone, full_name, password_hash) VALUES ('+963999990000', 'Upgrade Fixture', 'fixture') RETURNING id",
      ) as { id: string }[];
      await upgrade.query(`
        INSERT INTO addresses (user_id, city, area, is_default, created_at, label)
        VALUES ($1, 'City', 'Area', true, now() - interval '1 day', 'older'),
               ($1, 'City', 'Area', true, now(), 'newer')`, [id]);
      const insertOtp = `
        INSERT INTO otp_challenges (user_id, phone, purpose, code_hash, expires_at)
        VALUES ($1, '+963999990000', 'REGISTRATION', repeat('a', 64), now() + interval '5 minutes')`;
      await upgrade.query(insertOtp, [id]);
      const [{ id: suspended }] = await upgrade.query(
        "INSERT INTO users (phone, full_name, password_hash, status) VALUES ('+963999990001', 'Suspended Admin', 'fixture', 'SUSPENDED') RETURNING id",
      ) as { id: string }[];
      await upgrade.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'ADMIN'", [suspended]);
      await upgrade.query(`
        INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
        VALUES ($1, repeat('b', 64), gen_random_uuid(), now() + interval '1 day'),
               ($2, repeat('c', 64), gen_random_uuid(), now() + interval '1 day')`, [suspended, id]);
      await upgrade.destroy();

      upgrade = new DataSource(options);
      await upgrade.initialize();
      expect((await upgrade.runMigrations()).map(({ name }) => name))
        .toEqual(['AuthWriteIntegrity1790000003000', 'AdminAccessVersion1790000004000']);
      expect(await upgrade.query('SELECT label FROM addresses WHERE is_default'))
        .toEqual([{ label: 'newer' }]);
      expect(await upgrade.query('SELECT consumed_at IS NOT NULL AS consumed FROM otp_challenges'))
        .toEqual([{ consumed: true }]);
      expect(await upgrade.query('SELECT auth_version FROM users WHERE id = $1', [suspended])).toEqual([{ auth_version: 1 }]);
      expect(await upgrade.query('SELECT auth_version FROM users WHERE id = $1', [id])).toEqual([{ auth_version: 0 }]);
      expect(await upgrade.query('SELECT user_id, revoked_at IS NOT NULL AS revoked FROM refresh_tokens'))
        .toEqual(expect.arrayContaining([{ user_id: suspended, revoked: true }, { user_id: id, revoked: false }]));
      await expect(upgrade.query(
        "INSERT INTO addresses (user_id, city, area, is_default) VALUES ($1, 'City', 'Area', true)", [id],
      )).rejects.toMatchObject({ code: '23505' });
      await upgrade.query(insertOtp, [id]);
      await expect(upgrade.query(insertOtp, [id])).rejects.toMatchObject({ code: '23505' });
      expect(await upgrade.runMigrations()).toEqual([]);
    } finally {
      if (upgrade?.isInitialized) await upgrade.destroy();
      if (created) await admin.query(`DROP DATABASE "${upgradeDatabase}" WITH (FORCE)`);
      await admin.end();
    }
  }, 120000);

  it('fails closed through HTTP during a Redis disconnect and recovers after reconnect', async () => {
    const redis = app.get<Redis>(REDIS_CLIENT);
    const ended = new Promise<void>((resolve) => redis.once('end', resolve));
    redis.disconnect();
    await ended;
    const phone = `${phonePrefix}79`;
    try {
      await login(phone).expect(503)
        .expect(({ body }) => expect(body.error.code).toBe('AUTH_RATE_LIMIT_UNAVAILABLE'));
      await api().post('/api/v1/auth/forgot-password').send({ phone }).expect(503);
    } finally {
      await redis.connect();
    }
    await login(phone).expect(401);
  });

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
      .send({ phone, otp: '000000' })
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
        .send({ phone, otp: '000000' });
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
