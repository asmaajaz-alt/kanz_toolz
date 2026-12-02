import { DataSource } from 'typeorm';
import { AppDataSource } from '../data-source';
import { RoleEntity, UserRoleEntity } from '../../modules/auth/entities/auth.entities';
import { EmployeeEntity } from '../../modules/employees/entities/employee.entity';
import { UserEntity } from '../../modules/users/entities/users.entities';
import { assertDevelopmentSeedTarget, seedDevelopmentAccounts } from './development-accounts';
import { seedDevelopmentBusiness } from './development-business';

async function run(): Promise<void> {
  const source = new DataSource({
    ...AppDataSource.options,
    entities: [UserEntity, RoleEntity, UserRoleEntity, EmployeeEntity],
  });
  try {
    assertDevelopmentSeedTarget(source, process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Development seeding refused');
    process.exitCode = 1;
    return;
  }
  try {
    await source.initialize();
    const result = process.argv.includes('--accounts-only')
      ? { accounts: await seedDevelopmentAccounts(source, process.env), rows: 0 }
      : await seedDevelopmentBusiness(source, process.env);
    console.log(`Development seed completed. Accounts created: ${result.accounts}. Business rows created: ${result.rows}.`);
  } catch {
    console.error('Development seeding failed. Check the isolated database, migrations and fixture collisions.');
    process.exitCode = 1;
  } finally {
    if (source.isInitialized) await source.destroy();
  }
}

void run().catch(() => {
  console.error('Development seeding could not close the database connection cleanly.');
  process.exitCode = 1;
});
