import { MigrationInterface, QueryRunner } from 'typeorm';

export class IsolatePasswordResetGrants1790000001000 implements MigrationInterface {
  name = 'IsolatePasswordResetGrants1790000001000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE password_reset_grants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash varchar(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        expires_at timestamptz NOT NULL,
        consumed_at timestamptz,
        created_at timestamptz NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE INDEX password_reset_grants_user_idx ON password_reset_grants (user_id)
    `);
    // Legacy recovery rows contain both OTPs and grants with no discriminator.
    await queryRunner.query(`
      UPDATE otp_challenges SET consumed_at = now()
      WHERE purpose = 'PASSWORD_RESET' AND consumed_at IS NULL
    `);
  }

  async down(): Promise<void> {
    throw new Error('This migration is forward-only because legacy recovery credentials cannot be restored safely');
  }
}
