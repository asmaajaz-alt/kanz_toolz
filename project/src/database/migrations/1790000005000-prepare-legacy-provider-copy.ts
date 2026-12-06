import { MigrationInterface, QueryRunner } from 'typeorm';

export class PrepareLegacyProviderCopy1790000005000 implements MigrationInterface {
  name = 'PrepareLegacyProviderCopy1790000005000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Authorization removed historical verification data. Ownership can copy
    // the remaining business data using false when that flag is unavailable.
    await queryRunner.query(`
      ALTER TABLE IF EXISTS providers
        ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT false
    `);
  }

  async down(): Promise<void> {
    throw new Error('PrepareLegacyProviderCopy is forward-only');
  }
}
