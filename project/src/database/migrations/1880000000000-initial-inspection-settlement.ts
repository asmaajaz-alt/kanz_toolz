import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialInspectionSettlement1880000000000 implements MigrationInterface {
  name = 'InitialInspectionSettlement1880000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE insurance_settlements
        ALTER COLUMN insurance_decision_id DROP NOT NULL,
        ADD COLUMN condition_report_id uuid UNIQUE REFERENCES condition_reports(id) ON DELETE RESTRICT,
        ADD COLUMN payment_id uuid REFERENCES payments(id) ON DELETE RESTRICT,
        ADD COLUMN original_payment_reference text,
        ADD COLUMN refund_reference text UNIQUE,
        ADD COLUMN cash_received_confirmed boolean,
        ADD CONSTRAINT insurance_settlement_source CHECK (
          (condition_report_id IS NULL AND insurance_decision_id IS NOT NULL AND payment_id IS NULL)
          OR (condition_report_id IS NOT NULL AND insurance_decision_id IS NULL AND payment_id IS NOT NULL
            AND CASE
              WHEN decision = 'NOT_GOOD' THEN refund_reference IS NULL AND cash_received_confirmed IS NULL
              WHEN refund_method = 'ONLINE_MOCK' THEN refund_reference IS NOT NULL AND cash_received_confirmed IS NULL
              WHEN refund_method = 'CASH' THEN refund_reference IS NULL AND cash_received_confirmed IS TRUE
              ELSE false END)
        );

      CREATE OR REPLACE FUNCTION insurance_settlement_matches_decision()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE parent_decision insurance_decision; parent_item uuid; insured numeric(12,2);
      BEGIN
        IF NEW.condition_report_id IS NULL THEN
          SELECT decision, order_item_id INTO parent_decision, parent_item
          FROM insurance_decisions WHERE id = NEW.insurance_decision_id;
        ELSE
          SELECT insurance_decision, order_item_id INTO parent_decision, parent_item
          FROM condition_reports WHERE id = NEW.condition_report_id AND stage = 'RETURN' AND pickup_task_id IS NOT NULL;
          IF NOT EXISTS (
            SELECT 1 FROM payments p JOIN orders o ON o.id = p.order_id
            JOIN order_lines l ON l.order_id = o.id JOIN order_items i ON i.order_line_id = l.id
            WHERE i.id = NEW.order_item_id AND p.id = NEW.payment_id AND p.user_id = o.user_id
              AND p.currency = 'SYP' AND p.status = 'PAID' AND p.amount = o.total_amount
              AND p.transaction_reference IS NOT DISTINCT FROM NEW.original_payment_reference
              AND (NEW.refund_method IS NULL OR NEW.refund_method = p.payment_method)
              AND (NEW.refund_method IS DISTINCT FROM 'ONLINE_MOCK'
                OR NULLIF(btrim(p.transaction_reference), '') IS NOT NULL)
          ) THEN RAISE EXCEPTION 'INSURANCE_SETTLEMENT: original paid payment is required' USING ERRCODE = '23514'; END IF;
        END IF;
        SELECT insurance_amount INTO insured FROM order_items WHERE id = NEW.order_item_id;
        IF NEW.order_item_id IS DISTINCT FROM parent_item OR NEW.decision IS DISTINCT FROM parent_decision
          OR NEW.amount IS DISTINCT FROM insured THEN
          RAISE EXCEPTION 'INSURANCE_SETTLEMENT: item, decision and amount must match' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$;

      CREATE TRIGGER insurance_settlements_append_only BEFORE UPDATE OR DELETE ON insurance_settlements
      FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
    `);
  }
  async down(): Promise<void> { throw new Error('Inspection settlements are forward-only'); }
}
