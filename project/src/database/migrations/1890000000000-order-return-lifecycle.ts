import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrderReturnLifecycle1890000000000 implements MigrationInterface {
  name = 'OrderReturnLifecycle1890000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION order_return_evidence_complete(target_order uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$
        SELECT count(*) > 0 AND count(*) = count(custody.task_id)
        FROM order_lines l JOIN order_items i ON i.order_line_id = l.id
        LEFT JOIN order_tasks t ON t.order_item_id = i.id AND t.task_type = 'RETURN_PICKUP'
          AND t.status = 'COMPLETED' AND t.completed_at IS NOT NULL AND t.assigned_by IS NOT NULL AND t.assigned_at IS NOT NULL
        LEFT JOIN return_unit_events pickup ON pickup.task_id = t.id AND pickup.event_type = 'PICKED_UP'
          AND pickup.order_id = l.order_id AND pickup.unit_id = i.unit_id AND pickup.employee_id = t.assigned_employee_id
        LEFT JOIN condition_reports report ON report.order_item_id = i.id AND report.stage = 'RETURN'
          AND report.pickup_task_id = t.id AND report.actor_user_id = pickup.actor_user_id
          AND report.employee_id = pickup.employee_id AND report.insurance_decision IS NOT NULL
        LEFT JOIN return_unit_events custody ON custody.task_id = t.id AND custody.event_type = 'EMPLOYEE_RECEIVED'
          AND custody.order_id = l.order_id AND custody.unit_id = i.unit_id AND custody.inspection_id = report.id
          AND custody.employee_id = pickup.employee_id AND custody.actor_user_id = pickup.actor_user_id
          AND custody.company_location_id = pickup.company_location_id AND custody.company_location_id = t.company_location_id
        WHERE l.order_id = target_order
      $$;

      CREATE FUNCTION require_order_return_history() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.status <> 'RECEIVED' OR NOT order_return_evidence_complete(NEW.id) OR NOT EXISTS (
          SELECT 1 FROM order_status_history h JOIN users u ON u.id = h.changed_by
          JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE h.order_id = NEW.id AND h.from_status = 'RECEIVED' AND h.to_status = 'RETURNED'
            AND h.created_at >= transaction_timestamp() AND r.name = 'ADMIN'
            AND u.status = 'ACTIVE' AND u.phone_verified_at IS NOT NULL AND u.deleted_at IS NULL
        ) THEN
          RAISE EXCEPTION 'ORDER_RETURN: completed evidence and Admin history required' USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END $$;

      CREATE CONSTRAINT TRIGGER orders_return_requires_evidence
      AFTER UPDATE OF status ON orders DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.status = 'RETURNED' AND OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION require_order_return_history();
    `);
  }
  async down(): Promise<void> { throw new Error('Order return lifecycle is forward-only'); }
}
