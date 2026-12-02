import { MigrationInterface, QueryRunner } from 'typeorm';

export class SupplierPayoutObligations1940000000000 implements MigrationInterface {
  name = 'SupplierPayoutObligations1940000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE payouts ALTER COLUMN payout_method DROP NOT NULL;
      ALTER TABLE payouts ADD CONSTRAINT payouts_method_required_for_disbursement
        CHECK (payout_method IS NOT NULL OR status NOT IN ('PROCESSING', 'PAID'));

      CREATE FUNCTION create_supplier_payout_obligations() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        WITH attributed AS (
          SELECT i.id, i.owner_user_id, i.owner_amount
          FROM order_lines l JOIN order_items i ON i.order_line_id = l.id
          WHERE l.order_id = NEW.id AND i.owner_user_id IS NOT NULL
        ), created AS (
          INSERT INTO payouts (order_id, owner_user_id, amount, currency)
          SELECT NEW.id, owner_user_id, SUM(owner_amount), NEW.currency
          FROM attributed GROUP BY owner_user_id
          ON CONFLICT (owner_user_id, order_id) DO NOTHING
          RETURNING id, owner_user_id
        )
        INSERT INTO payout_items (payout_id, order_item_id, amount)
        SELECT c.id, a.id, a.owner_amount FROM created c JOIN attributed a USING (owner_user_id);
        RETURN NULL;
      END;
      $$;

      CREATE TRIGGER orders_create_supplier_payouts AFTER UPDATE OF status ON orders
        FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'QUALITY_CHECKED')
        EXECUTE FUNCTION create_supplier_payout_obligations();

      CREATE FUNCTION verified_supplier_payout_collection(target_order uuid) RETURNS uuid
      LANGUAGE plpgsql AS $$
      DECLARE collected_payment uuid;
      BEGIN
        -- Serialize verification with collection and any concurrent payment changes.
        PERFORM id FROM payments WHERE order_id = target_order FOR SHARE;
        SELECT p.id INTO collected_payment
        FROM payments p JOIN orders o ON o.id = p.order_id
        WHERE o.id = target_order AND p.user_id = o.user_id
          AND p.status = 'PAID' AND p.paid_at IS NOT NULL
          AND p.amount = o.total_amount AND p.currency = 'SYP' AND o.currency = 'SYP'
          AND EXISTS (
            SELECT 1 FROM ledger_entries le WHERE le.payment_id = p.id AND le.order_id = o.id
              AND le.entry_type = 'CHECKOUT_PAYMENT_COLLECTED' AND le.amount = p.amount AND le.currency = p.currency
          )
          AND (
            p.payment_method = 'ONLINE_MOCK' OR (p.payment_method = 'CASH' AND EXISTS (
              SELECT 1 FROM cash_remittances r JOIN order_tasks t ON t.id = r.order_task_id
              JOIN order_items i ON i.id = t.order_item_id JOIN order_lines l ON l.id = i.order_line_id
              WHERE r.payment_id = p.id AND r.amount = p.amount AND l.order_id = o.id
                AND t.task_type = 'DELIVERY_TO_CLIENT' AND t.assigned_employee_id = r.employee_id
            ))
          );
        RETURN collected_payment;
      END;
      $$;

      CREATE FUNCTION require_supplier_payout_collection() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('APPROVED', 'PROCESSING', 'PAID')
          AND verified_supplier_payout_collection(NEW.order_id) IS NULL THEN
          RAISE EXCEPTION 'Verified original customer collection is required' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER payouts_require_verified_collection BEFORE UPDATE OF status ON payouts
        FOR EACH ROW EXECUTE FUNCTION require_supplier_payout_collection();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM payouts WHERE payout_method IS NULL) THEN
          RAISE EXCEPTION 'Cannot revert while payout obligations have no selected method';
        END IF;
      END $$;
      DROP TRIGGER payouts_require_verified_collection ON payouts;
      DROP FUNCTION require_supplier_payout_collection();
      DROP FUNCTION verified_supplier_payout_collection(uuid);
      DROP TRIGGER orders_create_supplier_payouts ON orders;
      DROP FUNCTION create_supplier_payout_obligations();
      ALTER TABLE payouts DROP CONSTRAINT payouts_method_required_for_disbursement;
      ALTER TABLE payouts ALTER COLUMN payout_method SET NOT NULL;
    `);
  }
}
