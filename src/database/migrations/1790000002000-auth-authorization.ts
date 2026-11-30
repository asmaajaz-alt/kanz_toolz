import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthAuthorization1790000002000 implements MigrationInterface {
  name = 'AuthAuthorization1790000002000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE roles DROP CONSTRAINT roles_name_allowed;
      ALTER TABLE roles ADD CONSTRAINT roles_name_allowed
        CHECK (name IN ('CLIENT', 'ADMIN', 'EMPLOYEE', 'SUPER_ADMIN'));
      INSERT INTO roles (name, description) VALUES ('SUPER_ADMIN', 'Manages administrator accounts');
      DELETE FROM permissions WHERE name = 'provider.activate';
      INSERT INTO permissions (name, description) VALUES
        ('admin.accounts.manage', 'Manage administrator accounts'),
        ('admin.employees.manage', 'Manage employee profiles');
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
      WHERE (r.name IN ('ADMIN', 'SUPER_ADMIN') AND p.name = 'admin.employees.manage')
         OR (r.name = 'SUPER_ADMIN' AND p.name = 'admin.accounts.manage');
      ALTER TABLE providers DROP COLUMN is_verified;
    `);
  }

  async down(): Promise<void> {
    throw new Error('This authorization migration is forward-only');
  }
}