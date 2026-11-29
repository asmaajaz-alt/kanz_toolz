import { MigrationInterface, QueryRunner } from 'typeorm';
import { splitSchemaStatements } from './initial-schema.sql';
import { schemaIntegritySql } from './schema-integrity.sql';

export class UnifiedUserOwnership1800000000000 implements MigrationInterface {
  name = 'UnifiedUserOwnership1800000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN business_name varchar(200),
        ADD COLUMN business_description text,
        ADD COLUMN business_city varchar(100),
        ADD COLUMN business_area varchar(150),
        ADD COLUMN business_street varchar(200),
        ADD COLUMN bank_name varchar(150),
        ADD COLUMN bank_account_holder varchar(150),
        ADD COLUMN bank_account_number varchar(64),
        ADD COLUMN owner_verified boolean NOT NULL DEFAULT false
    `);
    await queryRunner.query(`
      UPDATE users u
      SET business_name = p.business_name,
          business_description = p.description,
          business_city = p.city,
          business_area = p.area,
          business_street = p.street,
          bank_name = p.bank_name,
          bank_account_holder = p.bank_account_holder,
          bank_account_number = p.bank_account_number,
          owner_verified = p.is_verified
      FROM providers p
      WHERE p.user_id = u.id
    `);

    await queryRunner.query('DROP INDEX units_provider_idx');
    await queryRunner.query(`
      ALTER TABLE units ADD COLUMN owner_user_id uuid
    `);
    await queryRunner.query(`
      UPDATE units u SET owner_user_id = p.user_id
      FROM providers p WHERE p.id = u.provider_id
    `);
    await queryRunner.query(`
      ALTER TABLE units
        ALTER COLUMN owner_user_id DROP NOT NULL,
        DROP CONSTRAINT units_provider_id_fkey,
        DROP COLUMN provider_id,
        ADD CONSTRAINT units_owner_user_id_fkey
          FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE INDEX units_owner_cursor_idx
      ON units (owner_user_id, created_at DESC, id)
    `);

    await this.moveOwnerColumn(queryRunner, 'quote_items', true);
    await this.moveOwnerColumn(queryRunner, 'order_items', true);
    await queryRunner.query(`
      ALTER TABLE payouts
        DROP CONSTRAINT payouts_provider_id_order_id_key
    `);
    await queryRunner.query('DROP INDEX payouts_provider_cursor_idx');
    await queryRunner.query('DROP INDEX reviews_one_provider_per_order');
    await queryRunner.query(`
      ALTER TABLE reviews
        DROP CONSTRAINT reviews_provider_target,
        DROP CONSTRAINT reviews_tool_target
    `);
    await this.moveOwnerColumn(queryRunner, 'payouts', false);
    await this.moveOwnerColumn(queryRunner, 'ledger_entries', true);
    await this.moveOwnerColumn(queryRunner, 'reviews', true);

    await queryRunner.query(`
      ALTER TABLE quote_items
        RENAME COLUMN provider_amount TO owner_amount
    `);
    await queryRunner.query(`
      ALTER TABLE order_items
        RENAME COLUMN provider_amount TO owner_amount
    `);
    await queryRunner.query(`
      ALTER TABLE payout_confirmations
        RENAME COLUMN provider_payment_received_at TO owner_payment_received_at
    `);
    await queryRunner.query(`
      ALTER TABLE quote_items
        RENAME CONSTRAINT quote_items_commission_split TO quote_items_owner_commission_split
    `);
    await queryRunner.query(`
      ALTER TABLE order_items
        RENAME CONSTRAINT order_items_commission_split TO order_items_owner_commission_split
    `);
    await queryRunner.query(`
      ALTER TABLE payouts
        ADD CONSTRAINT payouts_owner_order_unique UNIQUE (owner_user_id, order_id)
    `);
    await queryRunner.query(`
      CREATE INDEX payouts_owner_cursor_idx
      ON payouts (owner_user_id, created_at DESC, id)
    `);

    await queryRunner.query(`ALTER TYPE review_target_type RENAME VALUE 'PROVIDER' TO 'OWNER'`);
    await queryRunner.query(`ALTER TYPE task_type RENAME VALUE 'PICKUP_FROM_PROVIDER' TO 'PICKUP_FROM_OWNER'`);
    await queryRunner.query(`ALTER TYPE task_type RENAME VALUE 'RETURN_TO_PROVIDER' TO 'RETURN_TO_OWNER'`);
    await queryRunner.query(`ALTER TYPE ledger_entry_type RENAME VALUE 'PROVIDER_EARNING' TO 'OWNER_EARNING'`);
    await queryRunner.query(`ALTER TYPE ledger_entry_type RENAME VALUE 'PROVIDER_PAYOUT_PAID' TO 'OWNER_PAYOUT_PAID'`);

    await queryRunner.query(`
      ALTER TABLE reviews
        ADD CONSTRAINT reviews_owner_target CHECK (
          target_type <> 'OWNER'
          OR (owner_user_id IS NOT NULL AND order_item_id IS NULL AND unit_id IS NULL)
        )
    `);
    await queryRunner.query(`
      ALTER TABLE reviews
        ADD CONSTRAINT reviews_tool_target CHECK (
          target_type <> 'TOOL'
          OR (order_item_id IS NOT NULL AND unit_id IS NOT NULL AND owner_user_id IS NULL)
        )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX reviews_one_owner_per_order
      ON reviews (order_id, user_id, owner_user_id)
      WHERE target_type = 'OWNER'
    `);

    await queryRunner.query(`
      ALTER TABLE roles DROP CONSTRAINT roles_name_allowed
    `);
    await queryRunner.query(`
      ALTER TABLE roles
      ADD CONSTRAINT roles_name_allowed
        CHECK (name IN ('CLIENT', 'ADMIN', 'SUPER_ADMIN', 'EMPLOYEE'))
    `);

    await queryRunner.query(`
      ALTER TABLE refresh_tokens
        ADD COLUMN access_jti uuid,
        ADD COLUMN access_expires_at timestamptz,
        ADD COLUMN access_revoked_at timestamptz
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX refresh_tokens_access_jti_unique
      ON refresh_tokens (access_jti) WHERE access_jti IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX refresh_tokens_user_access_expiry_idx
      ON refresh_tokens (user_id, access_expires_at)
    `);

    await queryRunner.query(`
      ALTER TABLE outbox_events
        ADD COLUMN attempts integer NOT NULL DEFAULT 0,
        ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN locked_until timestamptz,
        ADD COLUMN failed_at timestamptz,
        ADD CONSTRAINT outbox_events_attempts_nonnegative CHECK (attempts >= 0)
    `);
    await queryRunner.query(`
      CREATE INDEX outbox_events_due_idx
      ON outbox_events (next_attempt_at, created_at, id)
      WHERE published_at IS NULL AND failed_at IS NULL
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

    await queryRunner.query('DROP TABLE providers');
    await this.replaceIntegrityFunctions(queryRunner, 'owner');
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_owner_self_rental()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        renter_id uuid;
        owner_id uuid;
      BEGIN
        IF TG_TABLE_NAME = 'quote_items' THEN
          SELECT user_id INTO renter_id
          FROM checkout_quotes WHERE id = NEW.quote_id;
        ELSE
          SELECT o.user_id INTO renter_id
          FROM order_lines ol
          JOIN orders o ON o.id = ol.order_id
          WHERE ol.id = NEW.order_line_id;
        END IF;
        SELECT owner_user_id INTO owner_id FROM units WHERE id = NEW.unit_id;
        IF owner_id IS NOT NULL AND owner_id = renter_id THEN
          RAISE EXCEPTION 'OWNER_SELF_RENTAL: an owner cannot rent their own unit';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER quote_items_prevent_owner_self_rental
      BEFORE INSERT OR UPDATE ON quote_items
      FOR EACH ROW EXECUTE FUNCTION prevent_owner_self_rental()
    `);
    await queryRunner.query(`
      CREATE TRIGGER order_items_prevent_owner_self_rental
      BEFORE INSERT OR UPDATE ON order_items
      FOR EACH ROW EXECUTE FUNCTION prevent_owner_self_rental()
    `);
  }

  public async down(): Promise<void> {
    throw new Error(
      'Unified user ownership is not automatically reversible after owner listings or financial records are created.',
    );
  }

  private async moveOwnerColumn(
    queryRunner: QueryRunner,
    table: string,
    nullable: boolean,
  ): Promise<void> {
    await queryRunner.query(`ALTER TABLE ${table} ADD COLUMN owner_user_id uuid`);
    await queryRunner.query(`
      UPDATE ${table} t SET owner_user_id = p.user_id
      FROM providers p WHERE p.id = t.provider_id
    `);
    await queryRunner.query(`
      ALTER TABLE ${table}
        ${nullable ? '' : 'ALTER COLUMN owner_user_id SET NOT NULL,'}
        DROP CONSTRAINT ${table}_provider_id_fkey,
        DROP COLUMN provider_id,
        ADD CONSTRAINT ${table}_owner_user_id_fkey
          FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT
    `);
  }

  private async replaceIntegrityFunctions(
    queryRunner: QueryRunner,
    identity: 'owner',
  ): Promise<void> {
    const transformed = schemaIntegritySql
      .replaceAll('provider_id', `${identity}_user_id`)
      .replaceAll('provider_amount', `${identity}_amount`)
      .replaceAll('PROVIDER', 'OWNER')
      .replaceAll('provider', identity);
    const statements = splitSchemaStatements(transformed);

    for (const statement of statements) {
      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(statement)) continue;
      const trigger = statement.match(
        /^CREATE\s+(?:CONSTRAINT\s+)?TRIGGER\s+(\w+)[\s\S]*?\bON\s+(\w+)/i,
      );
      if (trigger) {
        await queryRunner.query(
          `DROP TRIGGER IF EXISTS ${trigger[1]} ON ${trigger[2]}`,
        );
      }
    }
    for (const statement of statements) {
      if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(statement)) continue;
      await queryRunner.query(statement);
    }
  }
}
