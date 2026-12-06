import { MigrationInterface, QueryRunner } from 'typeorm';

export class TechnicianVisits1920000000000 implements MigrationInterface {
  name = 'TechnicianVisits1920000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE technician_reservations
        ADD CONSTRAINT technician_confirmed_windows EXCLUDE USING gist
          (technician_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
          WHERE (status = 'CONFIRMED' AND technician_id IS NOT NULL),
        ADD CONSTRAINT technician_visit_identity UNIQUE (id, order_id, technician_id);

      CREATE TABLE technician_assignment_history (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        reservation_id uuid NOT NULL REFERENCES technician_reservations(id),
        previous_technician_id uuid REFERENCES technicians(id),
        technician_id uuid NOT NULL REFERENCES technicians(id),
        assigned_by uuid NOT NULL REFERENCES users(id),
        assigned_at timestamptz NOT NULL
      );

      CREATE INDEX technician_assignment_history_visit ON technician_assignment_history (reservation_id, assigned_at, id);

      INSERT INTO technician_assignment_history (reservation_id, technician_id, assigned_by, assigned_at)
        SELECT id, technician_id, assigned_by, assigned_at FROM technician_reservations
        WHERE technician_id IS NOT NULL AND assigned_by IS NOT NULL AND assigned_at IS NOT NULL;

      CREATE TABLE technician_visit_evidence (
        reservation_id uuid PRIMARY KEY,
        order_id uuid NOT NULL,
        technician_id uuid NOT NULL,
        actor_user_id uuid NOT NULL REFERENCES users(id),
        submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        outcome text NOT NULL CHECK (outcome IN ('COMPLETED', 'UNABLE_TO_COMPLETE')),
        FOREIGN KEY (reservation_id, order_id, technician_id)
          REFERENCES technician_reservations(id, order_id, technician_id)
      );

      CREATE TABLE technician_fee_refunds (
        reservation_id uuid PRIMARY KEY REFERENCES technician_visit_evidence(reservation_id),
        order_id uuid NOT NULL REFERENCES orders(id),
        payment_id uuid NOT NULL REFERENCES payments(id),
        amount numeric(12,2) NOT NULL CHECK (amount >= 0),
        currency varchar(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
        method payment_method NOT NULL,
        refund_reference text,
        actor_user_id uuid NOT NULL REFERENCES users(id),
        refunded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        CHECK ((method = 'ONLINE_MOCK') = (refund_reference IS NOT NULL))
      );

      CREATE FUNCTION reject_technician_record_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Technician assignment, evidence and refund records are append-only';
      END;
      $$;

      CREATE TRIGGER technician_assignment_append_only BEFORE UPDATE OR DELETE ON technician_assignment_history
        FOR EACH ROW EXECUTE FUNCTION reject_technician_record_mutation();
      CREATE TRIGGER technician_evidence_append_only BEFORE UPDATE OR DELETE ON technician_visit_evidence
        FOR EACH ROW EXECUTE FUNCTION reject_technician_record_mutation();
      CREATE TRIGGER technician_refund_append_only BEFORE UPDATE OR DELETE ON technician_fee_refunds
        FOR EACH ROW EXECUTE FUNCTION reject_technician_record_mutation();

      CREATE FUNCTION validate_technician_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM technician_reservations r JOIN technicians t ON t.id = r.technician_id
          JOIN employees e ON e.id = t.employee_id
          WHERE r.id = NEW.reservation_id AND r.technician_id = NEW.technician_id
            AND r.order_id = NEW.order_id AND r.status = 'CONFIRMED'
            AND r.assigned_at IS NOT NULL AND r.assigned_by IS NOT NULL AND e.user_id = NEW.actor_user_id
        ) THEN
          RAISE EXCEPTION 'Evidence requires a confirmed reservation and its assigned technician';
        END IF;
        NEW.submitted_at := clock_timestamp();
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER technician_evidence_validate BEFORE INSERT ON technician_visit_evidence
        FOR EACH ROW EXECUTE FUNCTION validate_technician_evidence();

      CREATE FUNCTION validate_technician_refund() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM technician_visit_evidence v JOIN technician_reservations r ON r.id = v.reservation_id
          JOIN orders o ON o.id = r.order_id JOIN payments p ON p.order_id = o.id
          WHERE v.reservation_id = NEW.reservation_id AND v.outcome = 'UNABLE_TO_COMPLETE'
            AND o.id = NEW.order_id AND NEW.amount = r.fee AND NEW.amount = o.technician_fee
            AND p.id = NEW.payment_id AND p.status = 'PAID' AND p.paid_at IS NOT NULL
            AND p.user_id = o.user_id AND p.amount = o.total_amount
            AND p.currency = NEW.currency AND o.currency = NEW.currency AND p.payment_method = NEW.method
            AND (NEW.method = 'ONLINE_MOCK' OR EXISTS (
              SELECT 1 FROM cash_remittances c WHERE c.payment_id = p.id AND c.amount = p.amount
            ))
            AND CASE WHEN NEW.method = 'CASH' THEN EXISTS (
              SELECT 1 FROM user_roles ur JOIN roles role ON role.id = ur.role_id
              WHERE ur.user_id = NEW.actor_user_id AND role.name = 'ADMIN'
            ) ELSE NEW.actor_user_id = v.actor_user_id END
        ) THEN
          RAISE EXCEPTION 'Refund requires the full frozen fee and a matching collected payment for the failed visit';
        END IF;
        NEW.refunded_at := clock_timestamp();
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER technician_refund_validate BEFORE INSERT ON technician_fee_refunds
        FOR EACH ROW EXECUTE FUNCTION validate_technician_refund();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM technician_assignment_history)
          OR EXISTS (SELECT 1 FROM technician_visit_evidence)
          OR EXISTS (SELECT 1 FROM technician_fee_refunds) THEN
          RAISE EXCEPTION 'Cannot revert technician visits while assignment, evidence or refund history exists';
        END IF;
      END $$;
      DROP TABLE technician_fee_refunds, technician_visit_evidence, technician_assignment_history;
      DROP FUNCTION reject_technician_record_mutation();
      DROP FUNCTION validate_technician_evidence();
      DROP FUNCTION validate_technician_refund();
      ALTER TABLE technician_reservations DROP CONSTRAINT technician_visit_identity,
        DROP CONSTRAINT technician_confirmed_windows;
    `);
  }
}
