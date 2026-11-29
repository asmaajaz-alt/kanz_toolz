import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { AppDataSource } from './data-source';
import { RoleEntity, UserRoleEntity } from '../modules/auth/entities/auth.entities';
import { UserEntity } from '../modules/users/entities/users.entities';

async function bootstrapSuperAdmin(): Promise<void> {
  const fullName = process.env.BOOTSTRAP_SUPER_ADMIN_FULL_NAME?.trim();
  const phone = process.env.BOOTSTRAP_SUPER_ADMIN_PHONE;
  const password = process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
  if (!fullName || !phone || !password) {
    throw new Error('BOOTSTRAP_SUPER_ADMIN_FULL_NAME, PHONE, and PASSWORD are required');
  }
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    throw new Error('BOOTSTRAP_SUPER_ADMIN_PHONE must use E.164 format');
  }
  if (password.length < 12 || password.length > 72) {
    throw new Error('BOOTSTRAP_SUPER_ADMIN_PASSWORD must contain 12 to 72 characters');
  }

  await AppDataSource.initialize();
  try {
    await AppDataSource.runMigrations();
    const users = AppDataSource.getRepository(UserEntity);
    if (await users.findOne({ where: { phone } })) {
      throw new Error('A user with BOOTSTRAP_SUPER_ADMIN_PHONE already exists');
    }
    const role = await AppDataSource.getRepository(RoleEntity)
      .findOne({ where: { name: 'SUPER_ADMIN' } });
    if (!role) throw new Error('SUPER_ADMIN role is missing after migrations');

    await AppDataSource.transaction(async (manager) => {
      const now = new Date();
      const user = await manager.getRepository(UserEntity).save({
        fullName,
        email: null,
        phone,
        passwordHash: await bcrypt.hash(password, 12),
        status: 'ACTIVE',
        phoneVerifiedAt: now,
        businessName: null,
        businessDescription: null,
        businessCity: null,
        businessArea: null,
        businessStreet: null,
        bankName: null,
        bankAccountHolder: null,
        bankAccountNumber: null,
        ownerVerified: false,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await manager.getRepository(UserRoleEntity).save({
        userId: user.id,
        roleId: role.id,
      });
      console.info(`Bootstrapped SUPER_ADMIN account ${user.id}`);
    });
  } finally {
    await AppDataSource.destroy();
  }
}

void bootstrapSuperAdmin().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Super Admin bootstrap failed');
  process.exitCode = 1;
});
