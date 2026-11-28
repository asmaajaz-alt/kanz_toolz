import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase2AuthIntegrity1790000000000 implements MigrationInterface {
  name = 'Phase2AuthIntegrity1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO roles (name, description)
      VALUES
        ('CLIENT', 'Standard customer account'),
        ('ADMIN', 'Platform administrator'),
        ('EMPLOYEE', 'Company operations employee')
      ON CONFLICT (name) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO permissions (name, description)
      VALUES
        ('account.read', 'Read account data'),
        ('account.update', 'Update account data'),
        ('provider.activate', 'Activate provider capability'),
        ('address.manage', 'Manage owned addresses'),
        ('employee.task.read', 'Read assigned employee tasks'),
        ('employee.task.update', 'Update assigned employee tasks'),
        ('admin.users.manage', 'Manage platform users'),
        ('admin.roles.manage', 'Manage platform roles')
      ON CONFLICT (name) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id
      FROM roles r
      CROSS JOIN permissions p
      WHERE
        (r.name = 'CLIENT' AND p.name IN ('account.read', 'account.update', 'provider.activate', 'address.manage'))
        OR (r.name = 'EMPLOYEE' AND p.name IN ('employee.task.read', 'employee.task.update'))
        OR (r.name = 'ADMIN')
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS otp_challenges_active_lookup_idx
      ON otp_challenges (phone, purpose, expires_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx
      ON refresh_tokens (family_id, revoked_at, expires_at)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS refresh_tokens_family_idx');
    await queryRunner.query('DROP INDEX IF EXISTS otp_challenges_active_lookup_idx');
  }
}
