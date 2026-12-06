import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthWriteIntegrity1790000003000 implements MigrationInterface {
  name = 'AuthWriteIntegrity1790000003000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE otp_challenges SET consumed_at = now() WHERE consumed_at IS NULL;
      ALTER TABLE otp_challenges ADD CONSTRAINT otp_unconsumed_requires_user
        CHECK (consumed_at IS NOT NULL OR user_id IS NOT NULL);
      CREATE UNIQUE INDEX otp_one_unconsumed_per_user_purpose
        ON otp_challenges (user_id, purpose) WHERE consumed_at IS NULL AND user_id IS NOT NULL;

      WITH ranked AS (
        SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS position
        FROM addresses WHERE is_default
      )
      UPDATE addresses SET is_default = false FROM ranked
      WHERE addresses.id = ranked.id AND ranked.position > 1;
      CREATE UNIQUE INDEX addresses_one_default_per_user ON addresses (user_id) WHERE is_default;
    `);
  }

  async down(): Promise<void> {
    throw new Error('This write integrity migration is forward-only');
  }
}
