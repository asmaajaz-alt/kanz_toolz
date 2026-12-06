import { MigrationInterface, QueryRunner } from 'typeorm';

export class CompanyOperationsAndSecurity1810000000000 implements MigrationInterface {
  name = 'CompanyOperationsAndSecurity1810000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_name_allowed
    `);
    await queryRunner.query(`
      ALTER TABLE roles
      ADD CONSTRAINT roles_name_allowed
        CHECK (name IN ('CLIENT', 'ADMIN', 'SUPER_ADMIN', 'EMPLOYEE'))
    `);
    await queryRunner.query(`
      INSERT INTO roles (name, description)
      VALUES ('SUPER_ADMIN', 'Administrator account manager')
      ON CONFLICT (name) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO permissions (name, description)
      VALUES ('super_admin.admins.manage', 'Manage administrator accounts')
      ON CONFLICT (name) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT role.id, permission.id
      FROM roles role
      CROSS JOIN permissions permission
      WHERE role.name = 'SUPER_ADMIN'
        AND permission.name = 'super_admin.admins.manage'
      ON CONFLICT DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO user_roles (user_id, role_id)
      SELECT account.id, role.id
      FROM users account
      CROSS JOIN roles role
      WHERE role.name = 'CLIENT'
        AND NOT EXISTS (
          SELECT 1 FROM user_roles assigned WHERE assigned.user_id = account.id
        )
      ON CONFLICT DO NOTHING
    `);

    await queryRunner.query(`
      ALTER TABLE users ADD COLUMN deleted_at timestamptz
    `);
    await queryRunner.query(`
      ALTER TABLE employees ADD COLUMN deleted_at timestamptz
    `);

    await queryRunner.query(`
      ALTER TABLE units
        ADD COLUMN ownership_type varchar(20) NOT NULL DEFAULT 'PROVIDER_OWNED',
        ADD COLUMN shipment_status varchar(24) NOT NULL DEFAULT 'NOT_APPROVED',
        ADD COLUMN company_received_at timestamptz,
        ADD COLUMN company_received_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        ADD COLUMN shipment_updated_at timestamptz,
        ADD COLUMN shipment_updated_by uuid REFERENCES users(id) ON DELETE RESTRICT,
        ADD CONSTRAINT units_ownership_type_allowed
          CHECK (ownership_type IN ('COMPANY_OWNED', 'PROVIDER_OWNED')),
        ADD CONSTRAINT units_ownership_owner_consistent
          CHECK (
            (ownership_type = 'COMPANY_OWNED' AND owner_user_id IS NULL)
            OR (ownership_type = 'PROVIDER_OWNED' AND owner_user_id IS NOT NULL)
          ),
        ADD CONSTRAINT units_shipment_status_allowed
          CHECK (shipment_status IN ('NOT_APPROVED', 'PENDING_SHIPMENT', 'IN_TRANSIT', 'RECEIVED')),
        ADD CONSTRAINT units_received_consistent
          CHECK (
            (shipment_status = 'RECEIVED' AND company_received_at IS NOT NULL)
            OR (shipment_status <> 'RECEIVED' AND company_received_at IS NULL)
          )
    `);
    await queryRunner.query(`
      UPDATE units
      SET shipment_status = CASE
        WHEN approval_status = 'APPROVED' THEN 'PENDING_SHIPMENT'
        ELSE 'NOT_APPROVED'
      END
    `);

    await queryRunner.query(`
      ALTER TYPE payout_method ADD VALUE IF NOT EXISTS 'ONLINE_MOCK'
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_new_bank_transfer_payout()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.payout_method = 'BANK_TRANSFER'
          AND (TG_OP = 'INSERT' OR OLD.payout_method IS DISTINCT FROM NEW.payout_method)
        THEN
          RAISE EXCEPTION 'BANK_TRANSFER is retained for historical payouts only';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER payouts_prevent_new_bank_transfer
      BEFORE INSERT OR UPDATE OF payout_method ON payouts
      FOR EACH ROW EXECUTE FUNCTION prevent_new_bank_transfer_payout()
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_new_bank_transfer_confirmation()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.method = 'BANK_TRANSFER' THEN
          RAISE EXCEPTION 'BANK_TRANSFER is retained for historical payouts only';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER payout_confirmations_prevent_bank_transfer
      BEFORE INSERT OR UPDATE OF method ON payout_confirmations
      FOR EACH ROW
      WHEN (NEW.method = 'BANK_TRANSFER')
      EXECUTE FUNCTION prevent_new_bank_transfer_confirmation()
    `);
    await queryRunner.query(`
      ALTER TABLE payout_confirmations
        DROP CONSTRAINT payout_confirmations_cash,
        ADD CONSTRAINT payout_confirmations_cash CHECK (
          method <> 'CASH' OR (
            employee_id IS NULL
            AND order_task_id IS NULL
            AND payment_reference IS NULL
            AND owner_payment_received_at IS NOT NULL
          )
        ),
        ADD CONSTRAINT payout_confirmations_online_mock CHECK (
          method::text <> 'ONLINE_MOCK' OR (
            employee_id IS NULL
            AND order_task_id IS NULL
            AND owner_payment_received_at IS NULL
            AND payment_reference IS NOT NULL
            AND char_length(btrim(payment_reference)) > 0
          )
        )
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION payout_confirmation_matches_method()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        payout_amount numeric(12,2);
        payout_method_value payout_method;
        payout_owner uuid;
      BEGIN
        SELECT amount, payout_method, owner_user_id
          INTO payout_amount, payout_method_value, payout_owner
        FROM payouts WHERE id = NEW.payout_id;
        IF NEW.method IS DISTINCT FROM payout_method_value THEN
          RAISE EXCEPTION 'PAYOUT_CONFIRMATION: method must match the payout';
        END IF;
        IF NEW.amount IS DISTINCT FROM payout_amount THEN
          RAISE EXCEPTION 'PAYOUT_CONFIRMATION: amount must equal the payout';
        END IF;
        IF NEW.method::text IN ('CASH', 'ONLINE_MOCK', 'BANK_TRANSFER') AND NOT EXISTS (
          SELECT 1 FROM user_roles ur
          JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = NEW.confirmed_by AND r.name = 'ADMIN'
        ) THEN
          RAISE EXCEPTION 'PAYOUT_CONFIRMATION: confirmation must be performed by an ADMIN';
        END IF;
        IF NEW.method::text IN ('CASH', 'ONLINE_MOCK') AND payout_owner IS NULL THEN
          RAISE EXCEPTION 'PAYOUT_CONFIRMATION: payout owner is required';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_obsolete_rental_task_types()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.task_type::text NOT IN ('DELIVERY_TO_CLIENT', 'RETURN_PICKUP') THEN
            RAISE EXCEPTION 'ORDER_TASK: new rental tasks must be DELIVERY_TO_CLIENT or RETURN_PICKUP';
          END IF;
        ELSIF NEW.task_type::text IS DISTINCT FROM OLD.task_type::text THEN
          IF NEW.task_type::text NOT IN ('DELIVERY_TO_CLIENT', 'RETURN_PICKUP') THEN
            RAISE EXCEPTION 'ORDER_TASK: new rental tasks must be DELIVERY_TO_CLIENT or RETURN_PICKUP';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER order_tasks_prevent_obsolete_types
      BEFORE INSERT OR UPDATE OF task_type ON order_tasks
      FOR EACH ROW EXECUTE FUNCTION prevent_obsolete_rental_task_types()
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION enforce_exactly_four_tasks()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        task_count integer;
        item_id uuid;
        has_legacy_tasks boolean;
      BEGIN
        item_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.order_item_id ELSE NEW.order_item_id END;
        SELECT COUNT(DISTINCT task_type),
               COALESCE(BOOL_OR(task_type::text IN ('PICKUP_FROM_OWNER', 'RETURN_TO_OWNER')), false)
          INTO task_count, has_legacy_tasks
        FROM order_tasks WHERE order_item_id = item_id;
        IF (has_legacy_tasks AND task_count <> 4)
          OR (NOT has_legacy_tasks AND task_count <> 2)
        THEN
          RAISE EXCEPTION 'ORDER_ITEM_TASKS: two new-flow tasks or four historical tasks are required';
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.order_item_id IS DISTINCT FROM NEW.order_item_id THEN
          SELECT COUNT(DISTINCT task_type),
                 COALESCE(BOOL_OR(task_type::text IN ('PICKUP_FROM_OWNER', 'RETURN_TO_OWNER')), false)
            INTO task_count, has_legacy_tasks
          FROM order_tasks WHERE order_item_id = OLD.order_item_id;
          IF (has_legacy_tasks AND task_count <> 4)
            OR (NOT has_legacy_tasks AND task_count <> 2)
          THEN
            RAISE EXCEPTION 'ORDER_ITEM_TASKS: two new-flow tasks or four historical tasks are required';
          END IF;
        END IF;
        RETURN NULL;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION order_item_requires_four_tasks()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        task_count integer;
        has_legacy_tasks boolean;
      BEGIN
        SELECT COUNT(DISTINCT task_type),
               COALESCE(BOOL_OR(task_type::text IN ('PICKUP_FROM_OWNER', 'RETURN_TO_OWNER')), false)
          INTO task_count, has_legacy_tasks
        FROM order_tasks WHERE order_item_id = NEW.id;
        IF (has_legacy_tasks AND task_count <> 4)
          OR (NOT has_legacy_tasks AND task_count <> 2)
        THEN
          RAISE EXCEPTION 'ORDER_ITEM_TASKS: two new-flow tasks or four historical tasks are required';
        END IF;
        RETURN NULL;
      END;
      $$
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_premature_order_close()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.status = 'CLOSED' AND OLD.status IS DISTINCT FROM 'CLOSED' THEN
          IF EXISTS (
            SELECT 1
            FROM order_items oi
            JOIN order_lines ol ON ol.id = oi.order_line_id
            WHERE ol.order_id = NEW.id
              AND NOT EXISTS (
                SELECT 1 FROM order_tasks task
                WHERE task.order_item_id = oi.id
                  AND task.task_type::text = CASE
                    WHEN EXISTS (
                      SELECT 1 FROM order_tasks historical
                      WHERE historical.order_item_id = oi.id
                        AND historical.task_type::text IN ('PICKUP_FROM_OWNER', 'RETURN_TO_OWNER')
                    ) THEN 'RETURN_TO_OWNER'
                    ELSE 'RETURN_PICKUP'
                  END
                  AND task.status = 'COMPLETED'
              )
          ) THEN
            RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: return tasks are incomplete';
          END IF;
          IF EXISTS (
            SELECT 1 FROM payouts payout
            WHERE payout.order_id = NEW.id
              AND (
                payout.status IS DISTINCT FROM 'PAID'
                OR NOT EXISTS (
                  SELECT 1 FROM payout_confirmations confirmation
                  WHERE confirmation.payout_id = payout.id
                )
                OR NOT EXISTS (
                  SELECT 1 FROM payout_items item
                  WHERE item.payout_id = payout.id
                )
                OR NOT EXISTS (
                  SELECT 1 FROM order_items item
                  JOIN order_lines line ON line.id = item.order_line_id
                  WHERE line.order_id = NEW.id
                    AND item.owner_user_id = payout.owner_user_id
                )
              )
          ) THEN
            RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every owner payout must be paid and confirmed';
          END IF;
          IF EXISTS (
            SELECT 1
            FROM order_items item
            JOIN order_lines line ON line.id = item.order_line_id
            WHERE line.order_id = NEW.id
              AND item.owner_user_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1
                FROM payout_items payout_item
                JOIN payouts payout ON payout.id = payout_item.payout_id
                JOIN payout_confirmations confirmation ON confirmation.payout_id = payout.id
                WHERE payout_item.order_item_id = item.id
                  AND payout.order_id = NEW.id
                  AND payout.owner_user_id = item.owner_user_id
                  AND payout.status = 'PAID'
              )
          ) THEN
            RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every owner unit needs a paid payout';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$
    `);

    await queryRunner.query(`
      INSERT INTO delivery_zones (name, city, delivery_fee, is_active)
      SELECT 'Damascus', 'Damascus', 50000, true
      WHERE NOT EXISTS (
        SELECT 1 FROM delivery_zones WHERE name = 'Damascus' AND city = 'Damascus'
      )
    `);
    await queryRunner.query(`
      UPDATE delivery_zones
      SET delivery_fee = 50000, is_active = true, updated_at = now()
      WHERE name = 'Damascus' AND city = 'Damascus'
    `);
    await queryRunner.query(`
      INSERT INTO delivery_zones (name, city, delivery_fee, is_active)
      SELECT 'Rural Damascus', 'Rural Damascus', 25000, true
      WHERE NOT EXISTS (
        SELECT 1 FROM delivery_zones
        WHERE name = 'Rural Damascus' AND city = 'Rural Damascus'
      )
    `);
    await queryRunner.query(`
      UPDATE delivery_zones
      SET delivery_fee = 25000, is_active = true, updated_at = now()
      WHERE name = 'Rural Damascus' AND city = 'Rural Damascus'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX delivery_zone_areas_normalized_unique
      ON delivery_zone_areas (LOWER(BTRIM(city)), LOWER(BTRIM(area)))
    `);
  }

  public async down(): Promise<void> {
    throw new Error(
      'Company operations adds role, inventory, and legacy payout safeguards that require a data-aware rollback.',
    );
  }
}
