import { MigrationInterface, QueryRunner } from 'typeorm';

export class ActivityLogsAndDeviceTokens1950000000000 implements MigrationInterface {
  name = 'ActivityLogsAndDeviceTokens1950000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE activity_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
        action varchar(100) NOT NULL,
        entity_type varchar(50) NOT NULL,
        entity_id uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX activity_logs_cursor_idx ON activity_logs (created_at DESC, id);

      CREATE TABLE fcm_device_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token varchar(512) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT fcm_device_tokens_token_unique UNIQUE (token)
      );
      CREATE INDEX fcm_device_tokens_user_idx ON fcm_device_tokens (user_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS fcm_device_tokens;
      DROP TABLE IF EXISTS activity_logs;
    `);
  }
}
