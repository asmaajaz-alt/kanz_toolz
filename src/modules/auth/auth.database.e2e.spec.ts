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
import { OtpOutboxService } from './otp-outbox.service';
import { parse } from 'yaml';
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
import { WhatsAppOtpSender } from './whatsapp-otp.sender';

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

  it('consumes a reset grant once and revokes existing refresh sessions', async () => {
    const phone = `${phonePrefix}4`;
    await register(phone);
    const initial = await verifyRegistration(phone).expect(201);
    const grant = await issueResetGrant(phone);
    expect(grant).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const results = await Promise.all([reset(grant), reset(grant)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 422]);
    expect(results.find(({ status }) => status === 422)?.body.error.code).toBe('RESET_TOKEN_INVALID');
    expect(await dataSource.query(
      'SELECT consumed_at FROM password_reset_grants WHERE token_hash = $1', [digest(grant)],
    )).toEqual([{ consumed_at: expect.any(Date) }]);
    await rotate(initial.body.data.refreshToken as string).expect(401);
    await login(phone).expect(401);
    await login(phone, newPassword).expect(201);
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
      if (result.status === 201) await rotate(result.body.data.refreshToken as string).expect(401);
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

  it('matches all registered API operations with served Swagger, static Swagger and Postman', async () => {
    const runtime = createWorkingSwagger(app);
    const staticDoc = parse(readFileSync('docs/Kanz-Tools-Frontend-Swagger-v1.1.yaml', 'utf8')) as OpenAPIObject;
    const served = await api().get('/docs-json').expect(200);
    await api().get('/docs-yaml').expect(200);
    await api().get('/docs').expect(200);
    expect(served.body).toEqual(staticDoc);
    expect(JSON.parse(JSON.stringify(runtime))).toEqual(staticDoc);
    const adapter = app.getHttpAdapter().getInstance() as { router: { stack: {
      route?: { path: string; methods: Record<string, boolean> };
    }[] } };
    const registered = adapter.router.stack.flatMap(({ route }) =>
      route?.path?.startsWith('/api/v1/') && !route.path.startsWith('/api/v1/test/')
        ? Object.keys(route.methods).map((method) => method.toUpperCase() + ' ' + route.path.replace(/:(\w+)/g, '{$1}'))
        : []);
    expect(registered).toHaveLength(26);
    const collection = JSON.parse(readFileSync('docs/Kanz-Tools-Auth.postman_collection.json', 'utf8')) as {
      variable: { key: string; value: string }[];
      item: { name: string; item: {
        request: { method: string; url: string; auth: { bearer: { value: string }[] }; body?: { raw: string } };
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
    const requests = collection.item.flatMap(({ item }) => item);
    const postmanSignatures = requests.map(({ request }) => {
      if (request.body) expect(() => JSON.parse(request.body!.raw)).not.toThrow();
      const token = request.auth?.bearer?.[0].value;
      if (token) {
        expect(['{{accessToken}}', '{{adminAccessToken}}', '{{superAdminAccessToken}}']).toContain(token);
        expect(collection.variable.find(({ key }) => key === token.slice(2, -2))?.value).toBe('');
      }
      const path = request.url.split('?')[0].replace('{{baseUrl}}', '')
        .replace(/\{\{(?:managedAdminId|employeeId)\}\}/, '{id}').replace('{{addressId}}', '{addressId}');
      return request.method + ' ' + path;
    });
    expect(postmanSignatures.sort()).toEqual(registered.sort());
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

  it('preserves assigned task relationships and removes employee-only access on deactivation', async () => {
    const admin = await actor(68, 'ADMIN');
    const worker = await actor(69);
    const path = '/api/v1/admin/employees';
    const employeeId = (await api().post(path).auth(admin.accessToken, { type: 'bearer' })
      .send({ userId: worker.id, employeeCode: 'TASK-HISTORY', jobTitle: 'DELIVERY' })
      .expect(201)).body.data.id as string;
    const tasks = await dataSource.transaction(async (manager) => {
      const rows = await manager.query(`
        WITH category AS (
          INSERT INTO categories (name, slug) VALUES ('Task Fixture', 'phase4-task-fixture') RETURNING id
        ), product AS (
          INSERT INTO products (category_id, name) SELECT id, 'Fixture' FROM category RETURNING id
        ), variant AS (
          INSERT INTO product_variants (product_id, name) SELECT id, 'Fixture' FROM product RETURNING id
        ), unit AS (
          INSERT INTO units (owner_user_id, variant_id, rental_price)
          SELECT $1::uuid, variant.id, 100 FROM variant
          RETURNING id, owner_user_id, variant_id
        ), address AS (
          INSERT INTO addresses (user_id, city, area) VALUES ($2, 'Fixture City', 'Fixture Area') RETURNING id
        ), zone AS (
          INSERT INTO delivery_zones (name, city, delivery_fee) VALUES ('Fixture Zone', 'Fixture City', 0) RETURNING id
        ), zone_area AS (
          INSERT INTO delivery_zone_areas (delivery_zone_id, city, area)
          SELECT id, 'Fixture City', 'Fixture Area' FROM zone
        ), order_row AS (
          INSERT INTO orders (order_number, user_id, rental_total, insurance_total, delivery_zone_id, delivery_fee, total_amount)
          SELECT 'PHASE4-FIXTURE', $2, 100, 0, id, 0, 100 FROM zone RETURNING id
        ), line AS (
          INSERT INTO order_lines (order_id, package_type, rental_start, rental_end, delivery_address_id)
          SELECT order_row.id, 'CUSTOM', now(), now() + interval '1 day', address.id
          FROM order_row CROSS JOIN address RETURNING id, rental_start, rental_end
        ), item AS (
          INSERT INTO order_items (order_line_id, unit_id, owner_user_id, variant_id, rental_start, rental_end,
            rental_price, platform_commission, owner_amount, insurance_amount)
          SELECT line.id, unit.id, unit.owner_user_id, unit.variant_id, line.rental_start, line.rental_end, 100, 15, 85, 0
          FROM line CROSS JOIN unit RETURNING id, unit_id, rental_start, rental_end
        ), booking AS (
          INSERT INTO unit_blocks (unit_id, order_item_id, blocked_period)
          SELECT unit_id, id, tstzrange(rental_start, rental_end, '[)') FROM item
        )
        INSERT INTO order_tasks (order_item_id, assigned_employee_id, task_type)
        SELECT item.id, $3, task.task_type FROM item
        CROSS JOIN (VALUES ('DELIVERY_TO_CLIENT'::task_type), ('RETURN_PICKUP'::task_type)) AS task(task_type)
        RETURNING id
      `, [admin.id, worker.id, employeeId]) as { id: string }[];
      return rows;
    });
    expect(tasks).toHaveLength(2);
    await expect(dataSource.query(
      "UPDATE orders SET status = 'CLOSED' WHERE order_number = 'PHASE4-FIXTURE'",
    )).rejects.toThrow('ORDER_CLOSE_BLOCKED: return tasks are incomplete');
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
