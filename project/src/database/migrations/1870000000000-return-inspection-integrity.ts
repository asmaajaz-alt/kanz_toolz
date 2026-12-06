import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnInspectionIntegrity1870000000000 implements MigrationInterface {
  name = 'ReturnInspectionIntegrity1870000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION require_return_pickup_inspection() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM condition_reports r
          JOIN order_tasks t ON t.id = r.pickup_task_id AND t.order_item_id = r.order_item_id
          JOIN order_items i ON i.id = r.order_item_id
          JOIN order_lines l ON l.id = i.order_line_id
          WHERE r.pickup_task_id = NEW.task_id AND r.stage = 'RETURN'
            AND r.actor_user_id = NEW.actor_user_id AND r.employee_id = NEW.employee_id
            AND i.unit_id = NEW.unit_id AND l.order_id = NEW.order_id
            AND t.task_type = 'RETURN_PICKUP' AND r.insurance_decision IS NOT NULL
        ) THEN
          RAISE EXCEPTION 'RETURN_PICKUP: initial inspection and explicit decision are required'
            USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END $$;

      CREATE CONSTRAINT TRIGGER return_pickup_requires_inspection
      AFTER INSERT ON return_unit_events DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.event_type = 'PICKED_UP')
      EXECUTE FUNCTION require_return_pickup_inspection();

      CREATE FUNCTION require_return_task_custody() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM return_unit_events e
          JOIN order_items i ON i.id = NEW.order_item_id
          JOIN order_lines l ON l.id = i.order_line_id
          WHERE e.task_id = NEW.id AND e.event_type = 'EMPLOYEE_RECEIVED'
            AND e.employee_id = NEW.assigned_employee_id AND e.unit_id = i.unit_id
            AND e.order_id = l.order_id AND e.company_location_id = NEW.company_location_id
        ) THEN
          RAISE EXCEPTION 'RETURN_TASK: matching company custody evidence is required'
            USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END $$;

      CREATE CONSTRAINT TRIGGER return_task_requires_custody
      AFTER UPDATE OF status ON order_tasks DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.task_type = 'RETURN_PICKUP' AND NEW.status = 'COMPLETED'
        AND OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION require_return_task_custody();
    `);
  }

  async down(): Promise<void> {
    throw new Error('Return inspection integrity is forward-only');
  }
}
