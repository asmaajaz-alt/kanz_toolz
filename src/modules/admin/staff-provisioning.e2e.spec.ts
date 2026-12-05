import { ExecutionContext, INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { createWorkingSwagger } from '../../config/working-openapi';
import { PermissionsGuard, RolesGuard } from '../auth/auth.guards';
import { RoleEntity, UserRoleEntity } from '../auth/entities/auth.entities';
import { EmployeesController } from '../employees/controllers/employees.controller';
import { EmployeesService } from '../employees/services/employees.service';
import { EmployeeEntity } from '../employees/entities/employee.entity';
import { UserEntity } from '../users/entities/users.entities';
import { AdminAccountsController } from './admin-accounts/controllers/admin-accounts.controller';
import { AdminAccountsService } from './admin-accounts/services/admin-accounts.service';
import { AdminController } from './management/controllers/admin.controller';
import { AdminService } from './management/services/admin.service';

describe('Staff provisioning HTTP contracts without a database', () => {
  let app: INestApplication;
  const password = 'FixturePassword!123';
  const userSaved = jest.fn(async (user: Partial<UserEntity>) => ({ ...user, id: 'fixture-user' }));
  const employeeSaved = jest.fn(async (employee: Partial<EmployeeEntity>) => ({ ...employee, id: 'fixture-employee' }));
  const grant = jest.fn(async (value: Partial<UserRoleEntity>) => value);
  const otp = jest.fn();
  const accounts = [
    { path: '/api/v1/admin/admins', actor: 'root', body: { fullName: 'Fixture Admin', phone: '+12025550180', password } },
    { path: '/api/v1/super-admin/admins', actor: 'root', body: { fullName: 'Fixture Admin', phone: '+12025550181', initialPassword: password } },
    { path: '/api/v1/admin/employee-accounts', actor: 'admin', body: {
      fullName: 'Fixture Employee', phone: '+12025550182', initialPassword: password, employeeCode: 'STAFF-82',
    } },
  ];
  const actors = {
    root: { roles: ['SUPER_ADMIN'], permissions: ['admin.accounts.manage'] },
    admin: { roles: ['ADMIN'], permissions: ['admin.employees.manage'] },
    client: { roles: ['CLIENT'], permissions: [] },
    employee: { roles: ['EMPLOYEE'], permissions: [] },
    restricted: { roles: ['ADMIN'], permissions: [] },
  };

  beforeAll(async () => {
    const roles = {
      findOne: async ({ where }: { where: { name: string } }) => ({ id: where.name }),
      findOneBy: async ({ name }: { name: string }) => ({ id: name }),
    };
    const employees = { create: (input: Partial<EmployeeEntity>) => input, save: employeeSaved };
    const links = {
      save: grant,
      createQueryBuilder: () => ({ insert: () => ({
        values: (link: Partial<UserRoleEntity>) => ({ orIgnore: () => ({ execute: () => grant(link) }) }),
      }) }),
    };
    const manager = {
      getRepository(entity: unknown) {
        if (entity === UserEntity) return users;
        if (entity === RoleEntity) return roles;
        if (entity === UserRoleEntity) return links;
        if (entity === EmployeeEntity) return employees;
        throw new Error('Unexpected repository');
      },
    };
    const source = { transaction: (work: (tx: typeof manager) => unknown) => work(manager) };
    const users = { create: (input: Partial<UserEntity>) => input, save: userSaved, manager: source };
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAccountsController, AdminController, EmployeesController],
      providers: [
        { provide: AdminAccountsService, useValue: new AdminAccountsService(
          users as never, roles as never, source as never, { sendAccountVerificationOtp: otp } as never,
        ) },
        { provide: AdminService, useValue: new AdminService(users as never, employees as never) },
        { provide: EmployeesService, useValue: new EmployeesService(
          employees as never, users as never, roles as never, source as never, { sendAccountVerificationOtp: otp } as never,
        ) },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.enableVersioning();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    const reflector = app.get(Reflector);
    app.useGlobalGuards({
      canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest<{ headers: { authorization?: string }; user?: object }>();
        const actor = req.headers.authorization?.replace('Bearer ', '') as keyof typeof actors;
        if (!Object.hasOwn(actors, actor)) throw new UnauthorizedException();
        req.user = actors[actor];
        return true;
      },
    }, new RolesGuard(reflector), new PermissionsGuard(reflector));
    await app.init();
  });

  afterAll(async () => app?.close());
  beforeEach(() => jest.clearAllMocks());

  it('matches the three provisioning contracts in frontend Swagger', () => {
    const runtime = createWorkingSwagger(app);
    const frontend = parse(readFileSync('Final-Deliverables/Kanz-Tools-Frontend-Swagger-v1.1.yaml', 'utf8'));
    for (const { path } of accounts) {
      expect(runtime.paths[path]?.post).toEqual(frontend.paths[path]?.post);
    }
  });

  it.each(accounts)('provisions an active account with a hash and no challenge on $path', async ({ path, actor, body }) => {
    const response = await request(app.getHttpServer()).post(path).auth(actor, { type: 'bearer' }).send(body).expect(201);
    if (path === '/api/v1/admin/admins') expect(response.body.phoneVerifiedAt).toEqual(expect.any(String));
    else expect(response.body.phoneVerified).toBe(true);
    expect(response.body).not.toHaveProperty('verification');
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(otp).not.toHaveBeenCalled();
    const [persisted] = userSaved.mock.calls[0];
    expect(persisted).toMatchObject({ status: 'ACTIVE', phoneVerifiedAt: expect.any(Date) });
    expect(await bcrypt.compare(password, persisted.passwordHash!)).toBe(true);
    expect(grant).toHaveBeenCalledWith({ userId: 'fixture-user', roleId: actor === 'root' ? 'ADMIN' : 'EMPLOYEE' });
    if (actor === 'admin') expect(employeeSaved).toHaveBeenCalledWith(expect.objectContaining({ isActive: true }));
  });

  it.each(accounts)('denies guests, Clients, Employees and non-authorized Admins on $path', async ({ path, body }) => {
    await request(app.getHttpServer()).post(path).send(body).expect(401);
    for (const actor of ['client', 'employee', 'restricted']) {
      await request(app.getHttpServer()).post(path).auth(actor, { type: 'bearer' }).send(body).expect(403);
    }
    if (path !== '/api/v1/admin/employee-accounts') {
      await request(app.getHttpServer()).post(path).auth('admin', { type: 'bearer' }).send(body).expect(403);
    }
    expect(userSaved).not.toHaveBeenCalled();
  });
});
