export const schemaIntegritySql = `
-- @@statement
CREATE UNIQUE INDEX unit_blocks_one_per_order_item ON unit_blocks (order_item_id) WHERE order_item_id IS NOT NULL
-- @@statement
CREATE UNIQUE INDEX ledger_one_checkout_collected ON ledger_entries (payment_id) WHERE entry_type = 'CHECKOUT_PAYMENT_COLLECTED' AND payment_id IS NOT NULL
-- @@statement
CREATE OR REPLACE FUNCTION enforce_exactly_four_tasks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = OLD.order_item_id;
    IF task_count <> 4 THEN
      RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
    END IF;
  ELSE
    SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = NEW.order_item_id;
    IF task_count <> 4 THEN
      RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.order_item_id IS DISTINCT FROM NEW.order_item_id THEN
      SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = OLD.order_item_id;
      IF task_count <> 4 THEN
        RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION delivery_tasks_share_employee()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  oid uuid;
  distinct_employees integer;
  first_item uuid;
  second_item uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    first_item := OLD.order_item_id;
    second_item := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    first_item := NEW.order_item_id;
    second_item := OLD.order_item_id;
  ELSE
    first_item := NEW.order_item_id;
    second_item := NULL;
  END IF;
  FOR oid IN
    SELECT DISTINCT ol.order_id
    FROM order_items oi
    JOIN order_lines ol ON ol.id = oi.order_line_id
    WHERE oi.id = first_item OR oi.id = second_item
  LOOP
    SELECT COUNT(DISTINCT t.assigned_employee_id) INTO distinct_employees
    FROM order_tasks t
    JOIN order_items oi ON oi.id = t.order_item_id
    JOIN order_lines ol ON ol.id = oi.order_line_id
    WHERE ol.order_id = oid
      AND t.task_type = 'DELIVERY_TO_CLIENT'
      AND t.assigned_employee_id IS NOT NULL;
    IF distinct_employees > 1 THEN
      RAISE EXCEPTION 'DELIVERY_TASK: all client deliveries for an order use one employee';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER order_tasks_one_delivery_employee
AFTER INSERT OR UPDATE OR DELETE ON order_tasks
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION delivery_tasks_share_employee()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_order_item_allocation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.order_line_id IS DISTINCT FROM OLD.order_line_id
    OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
    OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
    OR NEW.rental_start IS DISTINCT FROM OLD.rental_start
    OR NEW.rental_end IS DISTINCT FROM OLD.rental_end
    OR NEW.rental_price IS DISTINCT FROM OLD.rental_price
    OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
    OR NEW.platform_commission IS DISTINCT FROM OLD.platform_commission
    OR NEW.provider_amount IS DISTINCT FROM OLD.provider_amount
    OR NEW.insurance_amount IS DISTINCT FROM OLD.insurance_amount THEN
    RAISE EXCEPTION 'ORDER_ITEM: allocated unit, rental interval, and amounts are fixed';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER order_items_freeze_allocation BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION freeze_order_item_allocation()
-- @@statement
CREATE OR REPLACE FUNCTION order_item_has_matching_block()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (
    SELECT COUNT(*) FROM unit_blocks
    WHERE order_item_id = NEW.id
      AND unit_id = NEW.unit_id
      AND blocked_period = tstzrange(NEW.rental_start, NEW.rental_end, '[)')
  ) <> 1 THEN
    RAISE EXCEPTION 'UNIT_BLOCK: the order item needs one half-open booking block for its unit';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER order_items_require_booking_block
AFTER INSERT ON order_items
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION order_item_has_matching_block()
-- @@statement
CREATE OR REPLACE FUNCTION protect_order_linked_unit_block()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.order_item_id IS NOT NULL THEN
      RAISE EXCEPTION 'UNIT_BLOCK: an order booking cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.order_item_id IS NOT NULL OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id THEN
    IF NEW.unit_id IS DISTINCT FROM OLD.unit_id
      OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id
      OR NEW.blocked_period IS DISTINCT FROM OLD.blocked_period THEN
      RAISE EXCEPTION 'UNIT_BLOCK: an order booking interval cannot change';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER unit_blocks_protect_order_booking BEFORE UPDATE OR DELETE ON unit_blocks FOR EACH ROW EXECUTE FUNCTION protect_order_linked_unit_block()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_condition_report_after_decision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM insurance_decisions d
    WHERE d.pre_delivery_report_id = OLD.id OR d.return_report_id = OLD.id
  ) THEN
    IF NEW.stage IS DISTINCT FROM OLD.stage
      OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id
      OR NEW.condition_grade IS DISTINCT FROM OLD.condition_grade
      OR NEW.notes IS DISTINCT FROM OLD.notes THEN
      RAISE EXCEPTION 'CONDITION_REPORT: a report used by an insurance decision cannot change';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER condition_reports_freeze_after_decision BEFORE UPDATE ON condition_reports FOR EACH ROW EXECUTE FUNCTION freeze_condition_report_after_decision()
-- @@statement
CREATE OR REPLACE FUNCTION require_decision_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (SELECT COUNT(*) FROM insurance_decision_media WHERE decision_id = NEW.id) < 1 THEN
    RAISE EXCEPTION 'INSURANCE_DECISION: evidence is required';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER insurance_decisions_require_evidence
AFTER INSERT OR UPDATE ON insurance_decisions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION require_decision_evidence()
-- @@statement
CREATE OR REPLACE FUNCTION protect_decision_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (SELECT COUNT(*) FROM insurance_decision_media WHERE decision_id = OLD.decision_id) <= 1 THEN
    RAISE EXCEPTION 'INSURANCE_DECISION: the last evidence row cannot be deleted';
  END IF;
  RETURN OLD;
END;
$$
-- @@statement
CREATE TRIGGER insurance_decision_media_keep_evidence BEFORE DELETE ON insurance_decision_media FOR EACH ROW EXECUTE FUNCTION protect_decision_evidence()
-- @@statement
CREATE OR REPLACE FUNCTION insurance_settlement_matches_decision()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_decision insurance_decision;
  parent_item uuid;
  insured numeric(12,2);
BEGIN
  SELECT decision, order_item_id INTO parent_decision, parent_item
  FROM insurance_decisions WHERE id = NEW.insurance_decision_id;
  SELECT insurance_amount INTO insured FROM order_items WHERE id = NEW.order_item_id;
  IF NEW.order_item_id IS DISTINCT FROM parent_item THEN
    RAISE EXCEPTION 'INSURANCE_SETTLEMENT: settlement must use the decision order item';
  END IF;
  IF NEW.decision IS DISTINCT FROM parent_decision THEN
    RAISE EXCEPTION 'INSURANCE_SETTLEMENT: settlement decision must match the insurance decision';
  END IF;
  IF NEW.amount IS DISTINCT FROM insured THEN
    RAISE EXCEPTION 'INSURANCE_SETTLEMENT: amount must equal the order item insurance amount';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER insurance_settlements_match_decision BEFORE INSERT OR UPDATE ON insurance_settlements FOR EACH ROW EXECUTE FUNCTION insurance_settlement_matches_decision()
-- @@statement
CREATE OR REPLACE FUNCTION require_inspections_before_quality_check()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'QUALITY_CHECKED' AND OLD.status IS DISTINCT FROM 'QUALITY_CHECKED' THEN
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND (
          NOT EXISTS (SELECT 1 FROM condition_reports cr WHERE cr.order_item_id = oi.id AND cr.stage = 'PRE_DELIVERY')
          OR NOT EXISTS (SELECT 1 FROM condition_reports cr WHERE cr.order_item_id = oi.id AND cr.stage = 'RETURN')
          OR NOT EXISTS (SELECT 1 FROM insurance_decisions d WHERE d.order_item_id = oi.id)
        )
    ) THEN
      RAISE EXCEPTION 'QUALITY_CHECK_BLOCKED: every unit needs PRE_DELIVERY, RETURN, and an insurance decision';
    END IF;
    IF EXISTS (
      SELECT 1 FROM payouts p
      WHERE p.order_id = NEW.id
        AND (
          p.status IS DISTINCT FROM 'PENDING'
          OR NOT EXISTS (
            SELECT 1 FROM order_items oi
            JOIN order_lines ol ON ol.id = oi.order_line_id
            WHERE ol.order_id = NEW.id AND oi.provider_id = p.provider_id
          )
        )
    ) THEN
      RAISE EXCEPTION 'QUALITY_CHECK_BLOCKED: payouts at quality check must be PENDING and belong to a provider on the order';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND NOT EXISTS (
          SELECT 1 FROM payout_items pi
          JOIN payouts p ON p.id = pi.payout_id
          WHERE pi.order_item_id = oi.id
            AND p.order_id = NEW.id
            AND p.provider_id = oi.provider_id
            AND p.status = 'PENDING'
        )
    ) THEN
      RAISE EXCEPTION 'QUALITY_CHECK_BLOCKED: every unit must be included in its provider payout';
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER orders_require_inspections_for_quality_check
AFTER UPDATE ON orders
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION require_inspections_before_quality_check()
-- @@statement
CREATE OR REPLACE FUNCTION payout_item_matches_order_item()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  item_provider_amount numeric(12,2);
  item_provider uuid;
  item_order uuid;
  payout_provider uuid;
  payout_order uuid;
BEGIN
  SELECT oi.provider_amount, oi.provider_id, ol.order_id
    INTO item_provider_amount, item_provider, item_order
  FROM order_items oi
  JOIN order_lines ol ON ol.id = oi.order_line_id
  WHERE oi.id = NEW.order_item_id;
  SELECT provider_id, order_id INTO payout_provider, payout_order
  FROM payouts WHERE id = NEW.payout_id;
  IF item_provider IS DISTINCT FROM payout_provider OR item_order IS DISTINCT FROM payout_order THEN
    RAISE EXCEPTION 'PAYOUT_ITEM: item provider and order must match the payout';
  END IF;
  IF NEW.amount IS DISTINCT FROM item_provider_amount THEN
    RAISE EXCEPTION 'PAYOUT_ITEM: amount must equal the provider amount';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER payout_items_match_order_item BEFORE INSERT OR UPDATE ON payout_items FOR EACH ROW EXECUTE FUNCTION payout_item_matches_order_item()
-- @@statement
CREATE OR REPLACE FUNCTION payout_amount_matches_items()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  pid uuid;
  extra uuid;
  checked uuid;
  header numeric(12,2);
  item_sum numeric(12,2);
  item_count integer;
BEGIN
  IF TG_TABLE_NAME = 'payouts' THEN
    pid := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
    extra := NULL;
  ELSIF TG_OP = 'DELETE' THEN
    pid := OLD.payout_id;
    extra := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    pid := NEW.payout_id;
    extra := OLD.payout_id;
  ELSE
    pid := NEW.payout_id;
    extra := NULL;
  END IF;
  FOREACH checked IN ARRAY ARRAY[pid, extra]
  LOOP
    IF checked IS NULL THEN
      CONTINUE;
    END IF;
    SELECT amount INTO header FROM payouts WHERE id = checked;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;
    SELECT COALESCE(SUM(amount), 0), COUNT(*) INTO item_sum, item_count
    FROM payout_items WHERE payout_id = checked;
    IF item_count < 1 OR header IS DISTINCT FROM item_sum THEN
      RAISE EXCEPTION 'PAYOUT_AMOUNT: payout amount must equal the sum of its items';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER payouts_amount_matches_items
AFTER INSERT OR UPDATE OR DELETE ON payouts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION payout_amount_matches_items()
-- @@statement
CREATE CONSTRAINT TRIGGER payout_items_amount_matches_header
AFTER INSERT OR UPDATE OR DELETE ON payout_items
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION payout_amount_matches_items()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_confirmed_payout()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payout_confirmations WHERE payout_id = OLD.id) THEN
    IF NEW.amount IS DISTINCT FROM OLD.amount
      OR NEW.payout_method IS DISTINCT FROM OLD.payout_method
      OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
      OR NEW.order_id IS DISTINCT FROM OLD.order_id
      OR NEW.currency IS DISTINCT FROM OLD.currency THEN
      RAISE EXCEPTION 'PAYOUT: a confirmed payout snapshot cannot change';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER payouts_freeze_after_confirmation BEFORE UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION freeze_confirmed_payout()
-- @@statement
CREATE OR REPLACE FUNCTION protect_confirmed_payout_items()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payout_confirmations WHERE payout_id = OLD.payout_id) THEN
    RAISE EXCEPTION 'PAYOUT_ITEM: items of a confirmed payout cannot change';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER payout_items_protect_confirmed BEFORE UPDATE OR DELETE ON payout_items FOR EACH ROW EXECUTE FUNCTION protect_confirmed_payout_items()
-- @@statement
CREATE OR REPLACE FUNCTION protect_payout_confirmation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'PAYOUT_CONFIRMATION: a confirmation cannot be changed or deleted';
END;
$$
-- @@statement
CREATE TRIGGER payout_confirmations_are_permanent BEFORE UPDATE OR DELETE ON payout_confirmations FOR EACH ROW EXECUTE FUNCTION protect_payout_confirmation()
-- @@statement
CREATE OR REPLACE FUNCTION payout_confirmation_matches_method()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  task_order uuid;
  task_provider uuid;
  payout_amount numeric(12,2);
  payout_method_value payout_method;
  payout_order uuid;
  payout_provider uuid;
BEGIN
  SELECT amount, payout_method, order_id, provider_id
    INTO payout_amount, payout_method_value, payout_order, payout_provider
  FROM payouts WHERE id = NEW.payout_id;
  IF NEW.method IS DISTINCT FROM payout_method_value THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: method must match the payout';
  END IF;
  IF NEW.amount IS DISTINCT FROM payout_amount THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: amount must equal the payout';
  END IF;
  IF NEW.method = 'CASH' THEN
    SELECT t.task_type, t.assigned_employee_id, ol.order_id, oi.provider_id
      INTO task, assignee, task_order, task_provider
    FROM order_tasks t
    JOIN order_items oi ON oi.id = t.order_item_id
    JOIN order_lines ol ON ol.id = oi.order_line_id
    WHERE t.id = NEW.order_task_id;
    IF task IS DISTINCT FROM 'RETURN_TO_PROVIDER' THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash task must be RETURN_TO_PROVIDER';
    END IF;
    IF assignee IS DISTINCT FROM NEW.employee_id THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash employee must be assigned to the return task';
    END IF;
    IF task_order IS DISTINCT FROM payout_order OR task_provider IS DISTINCT FROM payout_provider THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash task must belong to the payout order and provider';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM payout_items pi
      WHERE pi.payout_id = NEW.payout_id AND pi.order_item_id = (
        SELECT order_item_id FROM order_tasks WHERE id = NEW.order_task_id
      )
    ) THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash task must belong to a unit on the payout';
    END IF;
  END IF;
  IF NEW.method = 'BANK_TRANSFER' AND NOT EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = NEW.confirmed_by AND r.name = 'ADMIN'
  ) THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: bank transfer must be confirmed by an ADMIN';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION payout_paid_requires_confirmation_and_ledger()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'PAID' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'PAID') THEN
    IF TG_OP = 'INSERT' OR OLD.status NOT IN ('APPROVED', 'PROCESSING') THEN
      RAISE EXCEPTION 'PAYOUT_STATUS: PAID is allowed only from APPROVED or PROCESSING';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM payout_confirmations WHERE payout_id = NEW.id) THEN
      RAISE EXCEPTION 'PAYOUT_STATUS: PAID requires a confirmation';
    END IF;
    IF (
      SELECT COUNT(*) FROM ledger_entries
      WHERE payout_id = NEW.id AND entry_type = 'PROVIDER_PAYOUT_PAID'
    ) <> 1 THEN
      RAISE EXCEPTION 'PAYOUT_STATUS: PAID requires exactly one provider payout ledger entry';
    END IF;
    IF (
      SELECT amount FROM ledger_entries
      WHERE payout_id = NEW.id AND entry_type = 'PROVIDER_PAYOUT_PAID'
    ) IS DISTINCT FROM NEW.amount THEN
      RAISE EXCEPTION 'PAYOUT_STATUS: ledger amount must equal the payout';
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER payouts_paid_requires_confirmation_and_ledger
AFTER INSERT OR UPDATE ON payouts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION payout_paid_requires_confirmation_and_ledger()
-- @@statement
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
          SELECT 1 FROM order_tasks t
          WHERE t.order_item_id = oi.id
            AND t.task_type = 'RETURN_TO_PROVIDER'
            AND t.status = 'COMPLETED'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: return tasks are incomplete';
    END IF;
    IF EXISTS (
      SELECT 1 FROM payouts p
      WHERE p.order_id = NEW.id
        AND (
          p.status IS DISTINCT FROM 'PAID'
          OR NOT EXISTS (SELECT 1 FROM payout_confirmations pc WHERE pc.payout_id = p.id)
          OR NOT EXISTS (SELECT 1 FROM payout_items pi WHERE pi.payout_id = p.id)
          OR NOT EXISTS (
            SELECT 1 FROM order_items oi
            JOIN order_lines ol ON ol.id = oi.order_line_id
            WHERE ol.order_id = NEW.id AND oi.provider_id = p.provider_id
          )
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every provider payout must be paid and confirmed';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND NOT EXISTS (
          SELECT 1
          FROM payout_items pi
          JOIN payouts p ON p.id = pi.payout_id
          JOIN payout_confirmations pc ON pc.payout_id = p.id
          WHERE pi.order_item_id = oi.id
            AND p.order_id = NEW.id
            AND p.provider_id = oi.provider_id
            AND p.status = 'PAID'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every unit must be included in its paid provider payout';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION payment_matches_order_total()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  order_total numeric(12,2);
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR NEW.order_id IS DISTINCT FROM OLD.order_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
  ) THEN
    RAISE EXCEPTION 'PAYMENT: checkout amount and method are fixed';
  END IF;
  SELECT total_amount INTO order_total FROM orders WHERE id = NEW.order_id;
  IF NEW.amount IS DISTINCT FROM order_total THEN
    RAISE EXCEPTION 'PAYMENT: amount must equal the order total';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER payments_match_order_total BEFORE INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION payment_matches_order_total()
-- @@statement
CREATE OR REPLACE FUNCTION payment_paid_requires_collection()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'PAID' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'PAID') THEN
    IF NEW.payment_method = 'CASH' AND NOT EXISTS (
      SELECT 1 FROM cash_remittances WHERE payment_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'PAYMENT: cash becomes PAID only after the checkout remittance';
    END IF;
    IF NEW.payment_method = 'ONLINE_MOCK' AND EXISTS (
      SELECT 1 FROM cash_remittances WHERE payment_id = NEW.id
    ) THEN
      RAISE EXCEPTION 'PAYMENT: online mock cannot have a cash remittance';
    END IF;
    IF (
      SELECT COUNT(*) FROM ledger_entries
      WHERE payment_id = NEW.id AND entry_type = 'CHECKOUT_PAYMENT_COLLECTED'
    ) <> 1 THEN
      RAISE EXCEPTION 'PAYMENT: PAID requires exactly one checkout ledger entry';
    END IF;
    IF (
      SELECT amount FROM ledger_entries
      WHERE payment_id = NEW.id AND entry_type = 'CHECKOUT_PAYMENT_COLLECTED'
    ) IS DISTINCT FROM NEW.amount THEN
      RAISE EXCEPTION 'PAYMENT: checkout ledger amount must equal the payment';
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER payments_paid_requires_collection
AFTER INSERT OR UPDATE ON payments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION payment_paid_requires_collection()
-- @@statement
CREATE OR REPLACE FUNCTION cash_remittance_matches_delivery()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  pay_method payment_method;
  pay_amount numeric(12,2);
  pay_order uuid;
  task_order uuid;
BEGIN
  SELECT t.task_type, t.assigned_employee_id, ol.order_id
    INTO task, assignee, task_order
  FROM order_tasks t
  JOIN order_items oi ON oi.id = t.order_item_id
  JOIN order_lines ol ON ol.id = oi.order_line_id
  WHERE t.id = NEW.order_task_id;
  SELECT payment_method, amount, order_id
    INTO pay_method, pay_amount, pay_order
  FROM payments WHERE id = NEW.payment_id;
  IF task IS DISTINCT FROM 'DELIVERY_TO_CLIENT' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: task must be DELIVERY_TO_CLIENT';
  END IF;
  IF task_order IS DISTINCT FROM pay_order THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: delivery task must belong to the payment order';
  END IF;
  IF assignee IS DISTINCT FROM NEW.employee_id THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: employee must be assigned to the delivery task';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM order_tasks t
    JOIN order_items oi ON oi.id = t.order_item_id
    JOIN order_lines ol ON ol.id = oi.order_line_id
    WHERE ol.order_id = pay_order
      AND t.task_type = 'DELIVERY_TO_CLIENT'
      AND t.assigned_employee_id IS DISTINCT FROM NEW.employee_id
  ) THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: every delivery task on the order must be assigned to the collecting employee';
  END IF;
  IF pay_method IS DISTINCT FROM 'CASH' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: payment method must be CASH';
  END IF;
  IF NEW.amount IS DISTINCT FROM pay_amount THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: amount must equal the full checkout payment';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION protect_cash_remittance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'CASH_REMITTANCE: a remittance cannot be changed or deleted';
END;
$$
-- @@statement
CREATE TRIGGER cash_remittances_are_permanent BEFORE UPDATE OR DELETE ON cash_remittances FOR EACH ROW EXECUTE FUNCTION protect_cash_remittance()
-- @@statement
CREATE OR REPLACE FUNCTION ledger_entry_matches_financial_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  event_status text;
  event_amount numeric(12,2);
  settlement_decision insurance_decision;
BEGIN
  IF NEW.entry_type = 'PROVIDER_PAYOUT_PAID' THEN
    SELECT status::text, amount INTO event_status, event_amount FROM payouts WHERE id = NEW.payout_id;
    IF NEW.payout_id IS NULL OR event_status IS DISTINCT FROM 'PAID' OR NEW.amount IS DISTINCT FROM event_amount THEN
      RAISE EXCEPTION 'LEDGER: provider payout entry requires a PAID payout of the same amount';
    END IF;
  ELSIF NEW.entry_type = 'CHECKOUT_PAYMENT_COLLECTED' THEN
    SELECT status::text, amount INTO event_status, event_amount FROM payments WHERE id = NEW.payment_id;
    IF NEW.payment_id IS NULL OR event_status IS DISTINCT FROM 'PAID' OR NEW.amount IS DISTINCT FROM event_amount THEN
      RAISE EXCEPTION 'LEDGER: checkout entry requires a PAID payment of the same amount';
    END IF;
  ELSIF NEW.entry_type IN ('INSURANCE_REFUNDED', 'INSURANCE_RETAINED') THEN
    SELECT decision, amount INTO settlement_decision, event_amount
    FROM insurance_settlements WHERE id = NEW.insurance_settlement_id;
    IF NEW.insurance_settlement_id IS NULL OR NEW.amount IS DISTINCT FROM event_amount THEN
      RAISE EXCEPTION 'LEDGER: insurance entry must match the settlement amount';
    END IF;
    IF settlement_decision = 'GOOD' AND NEW.entry_type IS DISTINCT FROM 'INSURANCE_REFUNDED' THEN
      RAISE EXCEPTION 'LEDGER: a GOOD settlement can only be refunded';
    END IF;
    IF settlement_decision = 'NOT_GOOD' AND NEW.entry_type IS DISTINCT FROM 'INSURANCE_RETAINED' THEN
      RAISE EXCEPTION 'LEDGER: a NOT_GOOD settlement can only be retained';
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER ledger_entries_match_financial_event
AFTER INSERT ON ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION ledger_entry_matches_financial_event()
-- @@statement
CREATE OR REPLACE FUNCTION technician_matches_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  oid uuid;
  requested boolean;
  order_fee numeric(12,2);
  reservation_fee numeric(12,2);
  reservation_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    oid := OLD.order_id;
  ELSIF TG_TABLE_NAME = 'orders' THEN
    oid := NEW.id;
  ELSE
    oid := NEW.order_id;
  END IF;
  SELECT technician_requested, technician_fee INTO requested, order_fee FROM orders WHERE id = oid;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT COUNT(*), MIN(fee) INTO reservation_count, reservation_fee
  FROM technician_reservations WHERE order_id = oid;
  IF requested THEN
    IF reservation_count <> 1 OR reservation_fee IS DISTINCT FROM order_fee THEN
      RAISE EXCEPTION 'TECHNICIAN: the reservation fee must match the order';
    END IF;
  ELSIF reservation_count <> 0 OR order_fee <> 0 THEN
    RAISE EXCEPTION 'TECHNICIAN: an order without a technician has no reservation and a zero fee';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER orders_technician_matches_reservation
AFTER INSERT OR UPDATE ON orders
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION technician_matches_order()
-- @@statement
CREATE CONSTRAINT TRIGGER technician_reservations_match_order
AFTER INSERT OR UPDATE OR DELETE ON technician_reservations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION technician_matches_order()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_technician_reservation_terms()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
    OR NEW.fee IS DISTINCT FROM OLD.fee
    OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
    OR NEW.ends_at IS DISTINCT FROM OLD.ends_at THEN
    RAISE EXCEPTION 'TECHNICIAN: reservation fee and window are fixed after checkout';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER technician_reservations_freeze_terms BEFORE UPDATE ON technician_reservations FOR EACH ROW EXECUTE FUNCTION freeze_technician_reservation_terms()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_order_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
    OR NEW.rental_total IS DISTINCT FROM OLD.rental_total
    OR NEW.insurance_total IS DISTINCT FROM OLD.insurance_total
    OR NEW.delivery_zone_id IS DISTINCT FROM OLD.delivery_zone_id
    OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
    OR NEW.technician_requested IS DISTINCT FROM OLD.technician_requested
    OR NEW.technician_fee IS DISTINCT FROM OLD.technician_fee
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'ORDER_SNAPSHOT: checkout amounts, zone, and technician choice are fixed';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER orders_freeze_snapshot BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION freeze_order_snapshot()
-- @@statement
CREATE OR REPLACE FUNCTION enforce_order_delivery_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  oid uuid;
  zone uuid;
  fee numeric(12,2);
  zone_fee numeric(12,2);
  zone_active boolean;
  address_count integer;
  address_id uuid;
  address_city varchar(100);
  address_area varchar(150);
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    oid := NEW.id;
  ELSE
    oid := NEW.order_id;
  END IF;
  SELECT delivery_zone_id, delivery_fee INTO zone, fee FROM orders WHERE id = oid;
  SELECT COUNT(DISTINCT delivery_address_id), MIN(delivery_address_id::text)::uuid
    INTO address_count, address_id
  FROM order_lines WHERE order_id = oid;
  IF address_count <> 1 THEN
    RAISE EXCEPTION 'DELIVERY_ZONE: an order has exactly one delivery address';
  END IF;
  SELECT city, area INTO address_city, address_area FROM addresses WHERE id = address_id;
  IF NOT EXISTS (
    SELECT 1 FROM delivery_zone_areas za
    WHERE za.delivery_zone_id = zone
      AND za.city = address_city
      AND za.area = address_area
  ) THEN
    RAISE EXCEPTION 'DELIVERY_ZONE: the delivery address must belong to the order zone';
  END IF;
  IF TG_TABLE_NAME = 'orders' THEN
    SELECT delivery_fee, is_active INTO zone_fee, zone_active FROM delivery_zones WHERE id = zone;
    IF zone_active IS DISTINCT FROM true OR fee IS DISTINCT FROM zone_fee THEN
      RAISE EXCEPTION 'DELIVERY_ZONE: the order fee must match the active zone fee';
    END IF;
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE CONSTRAINT TRIGGER orders_delivery_snapshot
AFTER INSERT ON orders
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_order_delivery_snapshot()
-- @@statement
CREATE CONSTRAINT TRIGGER order_lines_one_delivery_address
AFTER INSERT ON order_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_order_delivery_snapshot()
-- @@statement
CREATE OR REPLACE FUNCTION freeze_order_line_address()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id
    OR NEW.delivery_address_id IS DISTINCT FROM OLD.delivery_address_id THEN
    RAISE EXCEPTION 'DELIVERY_ZONE: the order delivery address is fixed';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE TRIGGER order_lines_freeze_address BEFORE UPDATE ON order_lines FOR EACH ROW EXECUTE FUNCTION freeze_order_line_address()
`;

export const schemaIntegrityDownSql = `
-- @@statement
DROP TRIGGER IF EXISTS order_lines_freeze_address ON order_lines
-- @@statement
DROP TRIGGER IF EXISTS order_lines_one_delivery_address ON order_lines
-- @@statement
DROP TRIGGER IF EXISTS orders_delivery_snapshot ON orders
-- @@statement
DROP TRIGGER IF EXISTS orders_freeze_snapshot ON orders
-- @@statement
DROP TRIGGER IF EXISTS technician_reservations_freeze_terms ON technician_reservations
-- @@statement
DROP TRIGGER IF EXISTS technician_reservations_match_order ON technician_reservations
-- @@statement
DROP TRIGGER IF EXISTS orders_technician_matches_reservation ON orders
-- @@statement
DROP TRIGGER IF EXISTS ledger_entries_match_financial_event ON ledger_entries
-- @@statement
DROP TRIGGER IF EXISTS cash_remittances_are_permanent ON cash_remittances
-- @@statement
DROP TRIGGER IF EXISTS payments_paid_requires_collection ON payments
-- @@statement
DROP TRIGGER IF EXISTS payments_match_order_total ON payments
-- @@statement
DROP TRIGGER IF EXISTS payouts_paid_requires_confirmation_and_ledger ON payouts
-- @@statement
DROP TRIGGER IF EXISTS payout_confirmations_are_permanent ON payout_confirmations
-- @@statement
DROP TRIGGER IF EXISTS payout_items_protect_confirmed ON payout_items
-- @@statement
DROP TRIGGER IF EXISTS payouts_freeze_after_confirmation ON payouts
-- @@statement
DROP TRIGGER IF EXISTS payout_items_amount_matches_header ON payout_items
-- @@statement
DROP TRIGGER IF EXISTS payouts_amount_matches_items ON payouts
-- @@statement
DROP TRIGGER IF EXISTS payout_items_match_order_item ON payout_items
-- @@statement
DROP TRIGGER IF EXISTS orders_require_inspections_for_quality_check ON orders
-- @@statement
DROP TRIGGER IF EXISTS insurance_settlements_match_decision ON insurance_settlements
-- @@statement
DROP TRIGGER IF EXISTS insurance_decision_media_keep_evidence ON insurance_decision_media
-- @@statement
DROP TRIGGER IF EXISTS insurance_decisions_require_evidence ON insurance_decisions
-- @@statement
DROP TRIGGER IF EXISTS condition_reports_freeze_after_decision ON condition_reports
-- @@statement
DROP TRIGGER IF EXISTS unit_blocks_protect_order_booking ON unit_blocks
-- @@statement
DROP TRIGGER IF EXISTS order_items_require_booking_block ON order_items
-- @@statement
DROP TRIGGER IF EXISTS order_items_freeze_allocation ON order_items
-- @@statement
DROP TRIGGER IF EXISTS order_tasks_one_delivery_employee ON order_tasks
-- @@statement
DROP INDEX IF EXISTS ledger_one_checkout_collected
-- @@statement
DROP INDEX IF EXISTS unit_blocks_one_per_order_item
-- @@statement
CREATE OR REPLACE FUNCTION enforce_exactly_four_tasks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task_count integer;
  item_id uuid;
BEGIN
  item_id := COALESCE(NEW.order_item_id, OLD.order_item_id);
  SELECT COUNT(DISTINCT task_type) INTO task_count FROM order_tasks WHERE order_item_id = item_id;
  IF task_count <> 4 THEN
    RAISE EXCEPTION 'ORDER_ITEM_TASKS: exactly four delivery tasks are required';
  END IF;
  RETURN NULL;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION cash_remittance_matches_delivery()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  pay_method payment_method;
  pay_amount numeric(12,2);
BEGIN
  SELECT task_type, assigned_employee_id INTO task, assignee FROM order_tasks WHERE id = NEW.order_task_id;
  SELECT payment_method, amount INTO pay_method, pay_amount FROM payments WHERE id = NEW.payment_id;
  IF task IS DISTINCT FROM 'DELIVERY_TO_CLIENT' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: task must be DELIVERY_TO_CLIENT';
  END IF;
  IF assignee IS DISTINCT FROM NEW.employee_id THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: employee must be assigned to the delivery task';
  END IF;
  IF pay_method IS DISTINCT FROM 'CASH' THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: payment method must be CASH';
  END IF;
  IF NEW.amount IS DISTINCT FROM pay_amount THEN
    RAISE EXCEPTION 'CASH_REMITTANCE: amount must equal the full checkout payment';
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
CREATE OR REPLACE FUNCTION payout_confirmation_matches_method()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  task task_type;
  assignee uuid;
  payout_amount numeric(12,2);
  payout_method_value payout_method;
BEGIN
  SELECT amount, payout_method INTO payout_amount, payout_method_value FROM payouts WHERE id = NEW.payout_id;
  IF NEW.method IS DISTINCT FROM payout_method_value THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: method must match the payout';
  END IF;
  IF NEW.amount IS DISTINCT FROM payout_amount THEN
    RAISE EXCEPTION 'PAYOUT_CONFIRMATION: amount must equal the payout';
  END IF;
  IF NEW.method = 'CASH' THEN
    SELECT task_type, assigned_employee_id INTO task, assignee FROM order_tasks WHERE id = NEW.order_task_id;
    IF task IS DISTINCT FROM 'RETURN_TO_PROVIDER' THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash task must be RETURN_TO_PROVIDER';
    END IF;
    IF assignee IS DISTINCT FROM NEW.employee_id THEN
      RAISE EXCEPTION 'PAYOUT_CONFIRMATION: cash employee must be assigned to the return task';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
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
          SELECT 1 FROM order_tasks t
          WHERE t.order_item_id = oi.id
            AND t.task_type = 'RETURN_TO_PROVIDER'
            AND t.status = 'COMPLETED'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: return tasks are incomplete';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM order_items oi
      JOIN order_lines ol ON ol.id = oi.order_line_id
      WHERE ol.order_id = NEW.id
        AND NOT EXISTS (
          SELECT 1
          FROM payout_items pi
          JOIN payouts p ON p.id = pi.payout_id
          JOIN payout_confirmations pc ON pc.payout_id = p.id
          WHERE pi.order_item_id = oi.id
            AND p.status = 'PAID'
        )
    ) THEN
      RAISE EXCEPTION 'ORDER_CLOSE_BLOCKED: every unit requires a paid confirmed payout';
    END IF;
  END IF;
  RETURN NEW;
END;
$$
-- @@statement
DROP FUNCTION IF EXISTS freeze_order_line_address()
-- @@statement
DROP FUNCTION IF EXISTS enforce_order_delivery_snapshot()
-- @@statement
DROP FUNCTION IF EXISTS freeze_order_snapshot()
-- @@statement
DROP FUNCTION IF EXISTS freeze_technician_reservation_terms()
-- @@statement
DROP FUNCTION IF EXISTS technician_matches_order()
-- @@statement
DROP FUNCTION IF EXISTS ledger_entry_matches_financial_event()
-- @@statement
DROP FUNCTION IF EXISTS protect_cash_remittance()
-- @@statement
DROP FUNCTION IF EXISTS payment_paid_requires_collection()
-- @@statement
DROP FUNCTION IF EXISTS payment_matches_order_total()
-- @@statement
DROP FUNCTION IF EXISTS payout_paid_requires_confirmation_and_ledger()
-- @@statement
DROP FUNCTION IF EXISTS protect_payout_confirmation()
-- @@statement
DROP FUNCTION IF EXISTS protect_confirmed_payout_items()
-- @@statement
DROP FUNCTION IF EXISTS freeze_confirmed_payout()
-- @@statement
DROP FUNCTION IF EXISTS payout_amount_matches_items()
-- @@statement
DROP FUNCTION IF EXISTS payout_item_matches_order_item()
-- @@statement
DROP FUNCTION IF EXISTS require_inspections_before_quality_check()
-- @@statement
DROP FUNCTION IF EXISTS insurance_settlement_matches_decision()
-- @@statement
DROP FUNCTION IF EXISTS protect_decision_evidence()
-- @@statement
DROP FUNCTION IF EXISTS require_decision_evidence()
-- @@statement
DROP FUNCTION IF EXISTS freeze_condition_report_after_decision()
-- @@statement
DROP FUNCTION IF EXISTS protect_order_linked_unit_block()
-- @@statement
DROP FUNCTION IF EXISTS order_item_has_matching_block()
-- @@statement
DROP FUNCTION IF EXISTS freeze_order_item_allocation()
-- @@statement
DROP FUNCTION IF EXISTS delivery_tasks_share_employee()
`;
