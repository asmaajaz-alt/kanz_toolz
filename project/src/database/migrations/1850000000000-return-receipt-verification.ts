import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnReceiptVerification1850000000000 implements MigrationInterface {
  name = 'ReturnReceiptVerification1850000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE return_unit_events
        DROP CONSTRAINT return_unit_events_event_type_check,
        ADD CONSTRAINT return_unit_events_event_type_check
          CHECK (event_type IN ('PICKED_UP', 'MISSING', 'IN_CUSTODY', 'ARRIVED', 'COMPANY_RECEIVED')),
        ADD COLUMN actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
        ADD CONSTRAINT return_unit_events_actor_required
          CHECK (event_type NOT IN ('ARRIVED', 'COMPANY_RECEIVED') OR actor_user_id IS NOT NULL),
        ADD CONSTRAINT return_unit_events_legacy_custody_read_only CHECK (event_type <> 'IN_CUSTODY') NOT VALID,
        ADD COLUMN prerequisite_event_type text GENERATED ALWAYS AS (
          CASE event_type WHEN 'ARRIVED' THEN 'PICKED_UP' WHEN 'COMPANY_RECEIVED' THEN 'ARRIVED' END
        ) STORED,
        ADD UNIQUE (task_id, event_type, order_id, unit_id, employee_id, company_location_id),
        ADD FOREIGN KEY (task_id, prerequisite_event_type, order_id, unit_id, employee_id, company_location_id)
          REFERENCES return_unit_events (task_id, event_type, order_id, unit_id, employee_id, company_location_id)
    `);
    await queryRunner.query(`
      CREATE FUNCTION enforce_return_task_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE affected_order uuid;
      BEGIN
        IF NEW.task_type <> 'RETURN_PICKUP' OR NEW.assigned_employee_id IS NULL THEN RETURN NULL; END IF;
        SELECT l.order_id INTO affected_order FROM order_items i JOIN order_lines l ON l.id = i.order_line_id
          WHERE i.id = NEW.order_item_id;
        PERFORM id FROM orders WHERE id = affected_order FOR UPDATE;
        IF EXISTS (
          SELECT 1 FROM order_tasks t JOIN order_items i ON i.id = t.order_item_id
          JOIN order_lines l ON l.id = i.order_line_id
          WHERE l.order_id = affected_order AND t.task_type = 'RETURN_PICKUP'
            AND t.assigned_employee_id <> NEW.assigned_employee_id
        ) THEN RAISE EXCEPTION 'RETURN_TASK: all return tasks on an order must use one employee'; END IF;
        RETURN NULL;
      END $$;
      CREATE CONSTRAINT TRIGGER return_tasks_one_employee
      AFTER INSERT OR UPDATE OF assigned_employee_id, order_item_id, task_type ON order_tasks
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION enforce_return_task_assignment();
    `);
  }

  async down(): Promise<void> {
    throw new Error('Return receipt verification is forward-only');
  }
}
