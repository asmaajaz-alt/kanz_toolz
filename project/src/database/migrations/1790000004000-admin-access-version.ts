import { MigrationInterface, QueryRunner } from 'typeorm';

export class AdminAccessVersion1790000004000 implements MigrationInterface {
  name = 'AdminAccessVersion1790000004000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN auth_version integer NOT NULL DEFAULT 0 CHECK (auth_version >= 0);
      UPDATE users SET auth_version = 1
      WHERE status = 'SUSPENDED' AND EXISTS (
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = users.id AND r.name = 'ADMIN'
      );
      UPDATE refresh_tokens SET revoked_at = now()
      FROM users
      WHERE refresh_tokens.user_id = users.id AND users.auth_version = 1
        AND refresh_tokens.revoked_at IS NULL;
    `);
  }

  async down(): Promise<void> {
    throw new Error('This migration is forward-only to preserve access-token revocation');
  }
}
