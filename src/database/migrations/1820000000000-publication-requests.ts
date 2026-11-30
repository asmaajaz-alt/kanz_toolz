import { MigrationInterface, QueryRunner } from 'typeorm';

export class PublicationRequests1820000000000 implements MigrationInterface {
  name = 'PublicationRequests1820000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE publication_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        title varchar(200) NOT NULL,
        description text,
        condition_grade condition_grade,
        specifications jsonb,
        rental_price numeric(12,2) NOT NULL CHECK (rental_price > 0),
        status varchar(20) NOT NULL DEFAULT 'PENDING',
        reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        reviewed_at timestamptz,
        rejection_reason text,
        unit_id uuid UNIQUE REFERENCES units(id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT publication_requests_status_allowed
          CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
        CONSTRAINT publication_requests_review_consistent
          CHECK (
            (
              status = 'PENDING'
              AND reviewed_by IS NULL
              AND reviewed_at IS NULL
              AND rejection_reason IS NULL
              AND unit_id IS NULL
            )
            OR (
              status = 'APPROVED'
              AND reviewed_by IS NOT NULL
              AND reviewed_at IS NOT NULL
              AND rejection_reason IS NULL
              AND unit_id IS NOT NULL
            )
            OR (
              status = 'REJECTED'
              AND reviewed_by IS NOT NULL
              AND reviewed_at IS NOT NULL
              AND unit_id IS NULL
            )
          )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX publication_requests_owner_cursor_idx
      ON publication_requests (requested_by, created_at DESC, id)
    `);
    await queryRunner.query(`
      CREATE INDEX publication_requests_status_cursor_idx
      ON publication_requests (status, created_at DESC, id)
    `);
    await queryRunner.query(`
      CREATE TABLE publication_request_media (
        request_id uuid NOT NULL REFERENCES publication_requests(id) ON DELETE CASCADE,
        media_id uuid NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
        sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
        PRIMARY KEY (request_id, media_id)
      )
    `);

    await queryRunner.query('DROP TABLE IF EXISTS product_requests');
    await queryRunner.query('DROP TABLE IF EXISTS category_requests');
    await queryRunner.query('DROP TYPE IF EXISTS category_request_status');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS publication_request_media');
    await queryRunner.query('DROP TABLE IF EXISTS publication_requests');

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'category_request_status') THEN
          CREATE TYPE category_request_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
        END IF;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE TABLE category_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        name varchar(150) NOT NULL,
        description text,
        status category_request_status NOT NULL DEFAULT 'PENDING',
        rejection_reason text,
        approved_category_id uuid REFERENCES categories(id) ON DELETE RESTRICT,
        reviewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE product_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        reviewed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
        name varchar(200) NOT NULL,
        description text,
        brand varchar(100),
        safety_instructions text,
        variant_name varchar(200) NOT NULL,
        specifications jsonb,
        status varchar(20) NOT NULL DEFAULT 'PENDING',
        rejection_reason text,
        approved_product_id uuid REFERENCES products(id) ON DELETE RESTRICT,
        approved_variant_id uuid REFERENCES product_variants(id) ON DELETE RESTRICT,
        reviewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT product_requests_status_allowed
          CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
        CONSTRAINT product_requests_approval_pair
          CHECK (
            (status = 'APPROVED' AND approved_product_id IS NOT NULL AND approved_variant_id IS NOT NULL)
            OR (status <> 'APPROVED' AND approved_product_id IS NULL AND approved_variant_id IS NULL)
          )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX product_requests_owner_cursor_idx
      ON product_requests (requested_by, created_at DESC, id)
    `);
    await queryRunner.query(`
      CREATE INDEX product_requests_review_queue_idx
      ON product_requests (created_at, id)
      WHERE status = 'PENDING'
    `);
  }
}
