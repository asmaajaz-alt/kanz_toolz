import { DataSource } from 'typeorm';
import { AuthService } from '../../modules/auth/services/auth.service';
import { RoleEntity, UserRoleEntity } from '../../modules/auth/entities/auth.entities';
import { AccountRole } from '../../modules/auth/interfaces';
import { EmployeeEntity } from '../../modules/employees/entities/employee.entity';
import { UserEntity } from '../../modules/users/entities/users.entities';

interface DevelopmentAccount {
  id: string;
  phone: string;
  name: string;
  role: AccountRole;
  employee?: { code: string; jobTitle: string; active: boolean };
  provider?: string;
}

export const developmentAccounts: readonly DevelopmentAccount[] = [
  { id: 'ced7241b-023d-4b98-914e-1abf4b501001', phone: '+12025550101', name: 'Development Client', role: 'CLIENT' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501002', phone: '+12025550102', name: 'Development Super Admin', role: 'SUPER_ADMIN' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501003', phone: '+12025550103', name: 'Development Admin', role: 'ADMIN' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501004', phone: '+12025550104', name: 'Development Delivery', role: 'EMPLOYEE',
    employee: { code: 'DEV-DELIVERY', jobTitle: 'DELIVERY', active: true } },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501005', phone: '+12025550105', name: 'Development Technician', role: 'EMPLOYEE',
    employee: { code: 'DEV-TECHNICIAN', jobTitle: 'TECHNICIAN', active: true } },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501006', phone: '+12025550106', name: 'Development Support', role: 'EMPLOYEE',
    employee: { code: 'DEV-SUPPORT', jobTitle: 'SUPPORT', active: false } },
];

export const businessDevelopmentAccounts: readonly DevelopmentAccount[] = [
  { id: 'ced7241b-023d-4b98-914e-1abf4b501007', phone: '+12025550107', name: 'Development Client Two', role: 'CLIENT' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501008', phone: '+12025550108', name: 'Development Provider One', role: 'CLIENT', provider: 'Fixture Workshop One' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501009', phone: '+12025550109', name: 'Development Provider Two', role: 'CLIENT', provider: 'Fixture Workshop Two' },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501010', phone: '+12025550110', name: 'Development Delivery Two', role: 'EMPLOYEE',
    employee: { code: 'DEV-DELIVERY-2', jobTitle: 'DELIVERY', active: true } },
  { id: 'ced7241b-023d-4b98-914e-1abf4b501011', phone: '+12025550111', name: 'Development Technician Two', role: 'EMPLOYEE',
    employee: { code: 'DEV-TECHNICIAN-2', jobTitle: 'TECHNICIAN', active: true } },
];

export function assertDevelopmentSeedTarget(source: DataSource, env: NodeJS.ProcessEnv): string {
  const { options } = source;
  const database = options.type === 'postgres' ? options.database ?? '' : '';
  const allowedDatabase = /^kanz_[a-z0-9_]+_(dev|test)$/.test(database)
    || (database === 'kanz_tools' && env.NODE_ENV === 'development'
      && env.DEV_SEED_ALLOW_KANZ_TOOLS === 'true');
  if (
    (env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test')
    || env.DEV_SEED_ENABLED !== 'true'
    || options.type !== 'postgres'
    || !['localhost', '127.0.0.1', '::1'].includes(options.host ?? '')
    || !allowedDatabase
  ) {
    throw new Error('Development seeds require explicit opt-in and a loopback kanz_*_dev or kanz_*_test database, or the exact kanz_tools database in development with DEV_SEED_ALLOW_KANZ_TOOLS=true');
  }
  const password = env.DEV_SEED_PASSWORD;
  if (!password || !/\S/.test(password) || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Development seeds require a 12-character minimum and 72-byte maximum development password');
  }
  return password;
}

export async function seedDevelopmentAccounts(source: DataSource, env: NodeJS.ProcessEnv,
  accounts: readonly DevelopmentAccount[] = developmentAccounts): Promise<number> {
  const password = assertDevelopmentSeedTarget(source, env);

  return source.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [1952540516, 1]);
    const users = manager.getRepository(UserEntity);
    const employees = manager.getRepository(EmployeeEntity);
    const roles = manager.getRepository(RoleEntity);
    const links = manager.getRepository(UserRoleEntity);
    let created = 0;

    for (const account of accounts) {
      const existing = await users.findOneBy({ id: account.id });
      if (existing) {
        if (existing.phone !== account.phone) throw new Error('Development user identity collision');
        continue;
      }
      const now = new Date();
      await users.insert({
        id: account.id, phone: account.phone, fullName: account.name,
        passwordHash: await AuthService.hashPassword(password), status: 'ACTIVE',
        phoneVerifiedAt: now, createdAt: now, updatedAt: now,
        ...(account.provider ? { businessName: account.provider, ownerVerified: true } : {}),
      });
      const expected = new Set<AccountRole>(['CLIENT', account.role]);
      for (const name of expected) {
        const role = await roles.findOneByOrFail({ name });
        await links.insert({ userId: account.id, roleId: role.id });
      }
      if (account.employee) {
        await employees.insert({
          userId: account.id, employeeCode: account.employee.code, jobTitle: account.employee.jobTitle,
          isActive: account.employee.active, createdAt: now, updatedAt: now,
        });
      }
      created += 1;
    }
    return created;
  });
}
