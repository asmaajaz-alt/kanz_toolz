import { MigrationInterface, QueryRunner } from 'typeorm';

export class FailedTechnicianVisits1930000000000 implements MigrationInterface {
  name = 'FailedTechnicianVisits1930000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE technician_failed_fee_decisions (
        reservation_id uuid PRIMARY KEY REFERENCES technician_visit_evidence(reservation_id),
        order_id uuid NOT NULL REFERENCES orders(id),
        payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
        amount numeric(12,2) NOT NULL CHECK (amount >= 0),
        disposition text NOT NULL CHECK (disposition IN
          ('NO_REFUND_DUE', 'CASH_REFUND_PENDING', 'ONLINE_MOCK_REFUND_PENDING', 'ONLINE_MOCK_REFUNDED')),
        actor_user_id uuid NOT NULL REFERENCES users(id),
        decided_at timestamptz NOT NULL
      );

      CREATE FUNCTION validate_failed_technician_fee() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM id FROM payments WHERE id = NEW.payment_id FOR UPDATE;
        IF NOT EXISTS (
          SELECT 1 FROM technician_visit_evidence e
          JOIN technician_reservations r ON r.id = e.reservation_id
          JOIN orders o ON o.id = r.order_id JOIN payments p ON p.order_id = o.id
          WHERE e.reservation_id = NEW.reservation_id AND e.order_id = NEW.order_id
            AND e.outcome = 'UNABLE_TO_COMPLETE' AND NEW.actor_user_id = e.actor_user_id
            AND p.id = NEW.payment_id AND p.user_id = o.user_id AND p.amount = o.total_amount
            AND p.currency = 'SYP' AND o.currency = 'SYP'
            AND NEW.amount = r.fee AND NEW.amount = o.technician_fee
            AND NEW.disposition = CASE
              WHEN p.payment_method = 'CASH' AND p.status = 'PENDING' AND NOT EXISTS (
                SELECT 1 FROM cash_remittances c WHERE c.payment_id = p.id
              ) AND NOT EXISTS (
                SELECT 1 FROM technician_fee_refunds f WHERE f.reservation_id = r.id
              ) THEN 'NO_REFUND_DUE'
              WHEN p.payment_method = 'CASH' AND p.status = 'PAID' AND p.paid_at IS NOT NULL AND EXISTS (
                SELECT 1 FROM cash_remittances c WHERE c.payment_id = p.id AND c.amount = p.amount
              ) THEN 'CASH_REFUND_PENDING'
              WHEN p.payment_method = 'ONLINE_MOCK' AND p.status = 'PENDING' THEN 'ONLINE_MOCK_REFUND_PENDING'
              WHEN p.payment_method = 'ONLINE_MOCK' AND p.status = 'PAID' AND EXISTS (
                SELECT 1 FROM technician_fee_refunds f WHERE f.reservation_id = r.id AND f.payment_id = p.id
              ) THEN 'ONLINE_MOCK_REFUNDED'
            END
        ) THEN
          RAISE EXCEPTION 'Failed technician fee decision must match original payment and evidence';
        END IF;
        NEW.decided_at := clock_timestamp();
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER technician_failed_fee_validate BEFORE INSERT ON technician_failed_fee_decisions
        FOR EACH ROW EXECUTE FUNCTION validate_failed_technician_fee();
      CREATE TRIGGER technician_failed_fee_append_only BEFORE UPDATE OR DELETE ON technician_failed_fee_decisions
        FOR EACH ROW EXECUTE FUNCTION reject_technician_record_mutation();

      INSERT INTO technician_failed_fee_decisions (reservation_id, order_id, payment_id, amount, disposition, actor_user_id)
      SELECT r.id, r.order_id, p.id, r.fee, CASE
        WHEN p.payment_method = 'CASH' AND p.status = 'PAID' THEN 'CASH_REFUND_PENDING'
        WHEN p.payment_method = 'CASH' THEN 'NO_REFUND_DUE'
        WHEN p.status = 'PAID' THEN 'ONLINE_MOCK_REFUNDED'
        ELSE 'ONLINE_MOCK_REFUND_PENDING'
      END, e.actor_user_id
      FROM technician_visit_evidence e JOIN technician_reservations r ON r.id = e.reservation_id
      LEFT JOIN payments p ON p.order_id = r.order_id WHERE e.outcome = 'UNABLE_TO_COMPLETE';

      UPDATE technician_reservations r SET status = 'CANCELLED', updated_at = clock_timestamp()
        FROM technician_failed_fee_decisions f WHERE r.id = f.reservation_id AND r.status <> 'CANCELLED';

      CREATE FUNCTION require_failed_technician_resolution() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.outcome = 'UNABLE_TO_COMPLETE' AND NOT EXISTS (
          SELECT 1 FROM technician_reservations r JOIN technician_failed_fee_decisions f ON f.reservation_id = r.id
          WHERE r.id = NEW.reservation_id AND r.status = 'CANCELLED'
        ) THEN
          RAISE EXCEPTION 'Failed technician evidence requires cancellation and a fee decision';
        END IF;
        RETURN NULL;
      END;
      $$;

      CREATE CONSTRAINT TRIGGER technician_failure_requires_resolution AFTER INSERT ON technician_visit_evidence
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_failed_technician_resolution();

      CREATE FUNCTION prevent_failed_technician_reopening() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.status <> 'CANCELLED' AND EXISTS (
          SELECT 1 FROM technician_visit_evidence e WHERE e.reservation_id = OLD.id AND e.outcome = 'UNABLE_TO_COMPLETE'
        ) THEN
          RAISE EXCEPTION 'Failed technician visit cannot be reopened';
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER technician_failure_prevent_reopening BEFORE UPDATE OF status ON technician_reservations
        FOR EACH ROW EXECUTE FUNCTION prevent_failed_technician_reopening();

      CREATE FUNCTION prevent_waived_cash_collection() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE payment_uuid uuid;
      BEGIN
        IF TG_TABLE_NAME = 'cash_remittances' THEN
          payment_uuid := NEW.payment_id;
          PERFORM id FROM payments WHERE id = payment_uuid FOR UPDATE;
        ELSE
          IF NEW.status <> 'PAID' AND NEW.payment_method = OLD.payment_method THEN RETURN NEW; END IF;
          payment_uuid := OLD.id;
        END IF;
        IF EXISTS (
          SELECT 1 FROM technician_failed_fee_decisions WHERE payment_id = payment_uuid AND disposition = 'NO_REFUND_DUE'
        ) THEN
          RAISE EXCEPTION 'Original CASH checkout amount includes a waived technician fee';
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER technician_waiver_prevent_cash_remittance BEFORE INSERT ON cash_remittances
        FOR EACH ROW EXECUTE FUNCTION prevent_waived_cash_collection();
      CREATE TRIGGER technician_waiver_prevent_cash_payment BEFORE UPDATE OF status, payment_method ON payments
        FOR EACH ROW EXECUTE FUNCTION prevent_waived_cash_collection();

      CREATE FUNCTION require_failed_visit_mock_refund() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.status = 'PAID' AND EXISTS (
          SELECT 1 FROM technician_failed_fee_decisions f WHERE f.payment_id = NEW.id
            AND f.disposition = 'ONLINE_MOCK_REFUND_PENDING'
            AND NOT EXISTS (SELECT 1 FROM technician_fee_refunds r WHERE r.reservation_id = f.reservation_id)
        ) THEN
          RAISE EXCEPTION 'Paid ONLINE_MOCK payment requires its failed technician fee refund';
        END IF;
        RETURN NULL;
      END;
      $$;

      CREATE CONSTRAINT TRIGGER technician_collect_mock_with_refund AFTER UPDATE ON payments
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_failed_visit_mock_refund();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM technician_failed_fee_decisions) THEN
          RAISE EXCEPTION 'Cannot revert failed technician visits while fee decisions exist';
        END IF;
      END $$;
      DROP TRIGGER technician_waiver_prevent_cash_payment ON payments;
      DROP TRIGGER technician_collect_mock_with_refund ON payments;
      DROP TRIGGER technician_waiver_prevent_cash_remittance ON cash_remittances;
      DROP TRIGGER technician_failure_prevent_reopening ON technician_reservations;
      DROP TRIGGER technician_failure_requires_resolution ON technician_visit_evidence;
      DROP TABLE technician_failed_fee_decisions;
      DROP FUNCTION prevent_waived_cash_collection();
      DROP FUNCTION prevent_failed_technician_reopening();
      DROP FUNCTION require_failed_technician_resolution();
      DROP FUNCTION validate_failed_technician_fee();
      DROP FUNCTION require_failed_visit_mock_refund();
    `);
  }
}
