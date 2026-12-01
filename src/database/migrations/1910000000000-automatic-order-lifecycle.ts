import { MigrationInterface, QueryRunner } from 'typeorm';

export class AutomaticOrderLifecycle1910000000000 implements MigrationInterface {
  name = 'AutomaticOrderLifecycle1910000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER orders_return_requires_evidence ON orders;
      DROP TRIGGER orders_require_inspections_for_quality_check ON orders;
      DROP TRIGGER orders_prevent_premature_close ON orders;

      CREATE FUNCTION order_pickup_inspections(target_order uuid)
      RETURNS TABLE(item_id uuid, report_id uuid, actor_user_id uuid)
      LANGUAGE sql STABLE AS $$
        SELECT i.id, r.id, pickup.actor_user_id
        FROM order_lines l JOIN order_items i ON i.order_line_id = l.id
        LEFT JOIN order_tasks t ON t.order_item_id = i.id AND t.task_type = 'RETURN_PICKUP'
          AND t.status IN ('IN_PROGRESS', 'COMPLETED') AND t.started_at IS NOT NULL
          AND t.assigned_by IS NOT NULL AND t.assigned_at IS NOT NULL
        LEFT JOIN return_unit_events pickup ON pickup.task_id = t.id AND pickup.event_type = 'PICKED_UP'
          AND pickup.order_id = l.order_id AND pickup.unit_id = i.unit_id
          AND pickup.employee_id = t.assigned_employee_id
        LEFT JOIN condition_reports r ON r.order_item_id = i.id AND r.stage = 'RETURN'
          AND r.pickup_task_id = t.id AND r.actor_user_id = pickup.actor_user_id
          AND r.employee_id = pickup.employee_id AND r.insurance_decision IN ('GOOD', 'NOT_GOOD')
        WHERE l.order_id = target_order
      $$;

      CREATE OR REPLACE FUNCTION order_return_evidence_complete(target_order uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$
        SELECT count(*) > 0 AND count(*) = count(report_id)
        FROM order_pickup_inspections(target_order)
      $$;

      CREATE FUNCTION customer_order_financially_complete(target_order uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$
        SELECT EXISTS (
          SELECT 1 FROM payments p JOIN orders o ON o.id = p.order_id
          JOIN ledger_entries le ON le.payment_id = p.id AND le.order_id = o.id
            AND le.entry_type = 'CHECKOUT_PAYMENT_COLLECTED' AND le.amount = p.amount AND le.currency = p.currency
          WHERE o.id = target_order AND p.user_id = o.user_id AND p.status = 'PAID'
            AND p.amount = o.total_amount AND p.currency = o.currency
        ) AND NOT EXISTS (
          SELECT 1 FROM order_pickup_inspections(target_order) evidence
          JOIN order_items i ON i.id = evidence.item_id
          JOIN condition_reports r ON r.id = evidence.report_id
          WHERE i.insurance_amount > 0 AND NOT EXISTS (
            SELECT 1 FROM insurance_settlements s JOIN payments p ON p.id = s.payment_id
            JOIN ledger_entries le ON le.insurance_settlement_id = s.id
            WHERE s.order_item_id = i.id AND s.condition_report_id = r.id
              AND s.decision = r.insurance_decision AND s.amount = i.insurance_amount
              AND p.order_id = target_order AND p.status = 'PAID'
              AND le.order_id = target_order AND le.order_item_id = i.id AND le.payment_id = p.id
              AND le.amount = s.amount AND le.currency = p.currency
              AND ((s.decision = 'GOOD' AND s.refund_method = p.payment_method
                  AND i.insurance_status = 'REFUNDED' AND le.entry_type = 'INSURANCE_REFUNDED')
                OR (s.decision = 'NOT_GOOD' AND s.refund_method IS NULL
                  AND i.insurance_status = 'RETAINED' AND le.entry_type = 'INSURANCE_RETAINED'))
          )
        )
      $$;

      CREATE FUNCTION enforce_automatic_order_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          RAISE EXCEPTION 'ORDER_AUTOMATIC_LIFECYCLE: terminal status requires a transition' USING ERRCODE = '23514';
        END IF;
        IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
        IF NOT (
          (OLD.status = 'RECEIVED' AND NEW.status = 'RETURNED')
          OR (OLD.status = 'RETURNED' AND NEW.status = 'QUALITY_CHECKED')
          OR (OLD.status = 'QUALITY_CHECKED' AND NEW.status = 'CLOSED')
        ) OR NOT order_return_evidence_complete(NEW.id)
          OR (NEW.status = 'CLOSED' AND NOT customer_order_financially_complete(NEW.id))
          OR NOT EXISTS (
            SELECT 1 FROM order_status_history h
            WHERE h.order_id = NEW.id AND h.from_status = OLD.status AND h.to_status = NEW.status
              AND h.created_at >= transaction_timestamp()
              AND ((NEW.status = 'CLOSED' AND h.changed_by IS NULL AND h.reason = 'AUTOMATIC_CUSTOMER_CLOSURE')
                OR (NEW.status <> 'CLOSED' AND h.changed_by IN (
                  SELECT e.actor_user_id FROM order_pickup_inspections(NEW.id) e WHERE e.report_id IS NOT NULL
                )))
          ) THEN
          RAISE EXCEPTION 'ORDER_AUTOMATIC_LIFECYCLE: transition evidence or history incomplete' USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END $$;

      CREATE CONSTRAINT TRIGGER orders_automatic_lifecycle_evidence
      AFTER UPDATE OF status ON orders DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND
        (OLD.status IN ('RETURNED','QUALITY_CHECKED','CLOSED') OR NEW.status IN ('RETURNED','QUALITY_CHECKED','CLOSED')))
      EXECUTE FUNCTION enforce_automatic_order_lifecycle();

      CREATE CONSTRAINT TRIGGER orders_automatic_lifecycle_initial_status
      AFTER INSERT ON orders DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.status IN ('RETURNED','QUALITY_CHECKED','CLOSED'))
      EXECUTE FUNCTION enforce_automatic_order_lifecycle();

      CREATE FUNCTION advance_customer_order(target_order uuid, inspection_actor uuid DEFAULT NULL)
      RETURNS void LANGUAGE plpgsql AS $$
      DECLARE current_state order_status; next_state order_status; history_actor uuid; event_time timestamptz;
      BEGIN
        SELECT status INTO current_state FROM orders WHERE id = target_order FOR UPDATE;
        IF current_state IS NULL OR current_state NOT IN ('RECEIVED', 'RETURNED', 'QUALITY_CHECKED')
          OR NOT order_return_evidence_complete(target_order) THEN RETURN; END IF;
        IF inspection_actor IS NULL THEN
          SELECT e.actor_user_id INTO inspection_actor FROM order_pickup_inspections(target_order) e
          WHERE e.report_id IS NOT NULL ORDER BY e.report_id LIMIT 1;
        END IF;
        LOOP
          EXIT WHEN current_state = 'CLOSED';
          EXIT WHEN current_state = 'QUALITY_CHECKED' AND NOT customer_order_financially_complete(target_order);
          next_state := CASE current_state WHEN 'RECEIVED' THEN 'RETURNED'
            WHEN 'RETURNED' THEN 'QUALITY_CHECKED' ELSE 'CLOSED' END;
          history_actor := CASE WHEN next_state = 'CLOSED' THEN NULL ELSE inspection_actor END;
          event_time := clock_timestamp();
          INSERT INTO order_status_history(order_id, from_status, to_status, changed_by, reason, created_at)
            VALUES (target_order, current_state, next_state, history_actor,
              CASE WHEN next_state = 'CLOSED' THEN 'AUTOMATIC_CUSTOMER_CLOSURE' ELSE 'RETURN_INSPECTIONS_COMPLETE' END,
              event_time);
          UPDATE orders SET status = next_state,
            completed_at = CASE WHEN next_state = 'CLOSED' THEN event_time ELSE completed_at END
          WHERE id = target_order AND status = current_state;
          current_state := next_state;
        END LOOP;
      END $$;
    `);
  }

  async down(): Promise<void> { throw new Error('Automatic order lifecycle is forward-only'); }
}
