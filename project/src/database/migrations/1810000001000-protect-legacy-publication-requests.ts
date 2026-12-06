import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProtectLegacyPublicationRequests1810000001000 implements MigrationInterface {
  name = 'ProtectLegacyPublicationRequests1810000001000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('product_requests') IS NOT NULL THEN
          LOCK TABLE product_requests IN ACCESS EXCLUSIVE MODE;
          IF EXISTS (SELECT 1 FROM product_requests) THEN
            RAISE EXCEPTION 'Legacy product_requests contains records. Preserve and reconcile them before applying PublicationRequests1820000000000.';
          END IF;
        END IF;

        IF to_regclass('category_requests') IS NOT NULL THEN
          LOCK TABLE category_requests IN ACCESS EXCLUSIVE MODE;
          IF EXISTS (SELECT 1 FROM category_requests) THEN
            RAISE EXCEPTION 'Legacy category_requests contains records. Preserve and reconcile them before applying PublicationRequests1820000000000.';
          END IF;
        END IF;
      END
      $$
    `);
  }

  async down(): Promise<void> {
    throw new Error('ProtectLegacyPublicationRequests is forward-only');
  }
}
