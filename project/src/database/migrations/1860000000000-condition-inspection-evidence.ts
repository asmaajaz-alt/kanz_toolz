import { MigrationInterface, QueryRunner } from 'typeorm';

export class ConditionInspectionEvidence1860000000000 implements MigrationInterface {
  name = 'ConditionInspectionEvidence1860000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE return_unit_events ADD UNIQUE (task_id, event_type, actor_user_id)');
    await queryRunner.query(`
      ALTER TABLE condition_reports
        ADD COLUMN condition_description text,
        ADD COLUMN actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
        ADD COLUMN damage_findings jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN missing_components jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN pickup_task_id uuid,
        ADD COLUMN insurance_decision insurance_decision,
        ADD UNIQUE (id, pickup_task_id),
        ADD COLUMN pickup_event_type text GENERATED ALWAYS AS (
          CASE WHEN pickup_task_id IS NOT NULL THEN 'PICKED_UP'::text END
        ) STORED,
        ADD FOREIGN KEY (pickup_task_id, pickup_event_type, actor_user_id)
          REFERENCES return_unit_events (task_id, event_type, actor_user_id) ON DELETE RESTRICT,
        ADD CONSTRAINT condition_reports_findings_arrays CHECK (
          jsonb_typeof(damage_findings) = 'array' AND jsonb_typeof(missing_components) = 'array'
        ),
        ADD CONSTRAINT condition_reports_receipt_matches_stage CHECK (
          (stage = 'PRE_DELIVERY' AND pickup_task_id IS NULL AND insurance_decision IS NULL)
          OR (stage = 'RETURN' AND pickup_task_id IS NOT NULL AND actor_user_id IS NOT NULL AND insurance_decision IS NOT NULL)
        ) NOT VALID
    `);
    await queryRunner.query(`
      ALTER TABLE return_unit_events DROP CONSTRAINT return_unit_events_event_type_check,
        ADD CONSTRAINT return_unit_events_event_type_check CHECK
          (event_type IN ('PICKED_UP', 'MISSING', 'IN_CUSTODY', 'ARRIVED', 'COMPANY_RECEIVED', 'EMPLOYEE_RECEIVED')),
        ADD COLUMN inspection_id uuid,
        ADD CONSTRAINT return_unit_events_employee_receipt_check CHECK
          ((event_type = 'EMPLOYEE_RECEIVED' AND actor_user_id IS NOT NULL AND inspection_id IS NOT NULL)
            OR (event_type <> 'EMPLOYEE_RECEIVED' AND inspection_id IS NULL)),
        ADD FOREIGN KEY (inspection_id, task_id) REFERENCES condition_reports(id, pickup_task_id),
        ADD COLUMN employee_receipt_pickup text GENERATED ALWAYS AS
          (CASE WHEN event_type = 'EMPLOYEE_RECEIVED' THEN 'PICKED_UP'::text END) STORED,
        ADD FOREIGN KEY (task_id, employee_receipt_pickup, order_id, unit_id, employee_id, company_location_id)
          REFERENCES return_unit_events (task_id, event_type, order_id, unit_id, employee_id, company_location_id);
    `);
    await queryRunner.query(`
      CREATE TRIGGER condition_reports_append_only BEFORE UPDATE OR DELETE ON condition_reports
      FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
      CREATE TRIGGER condition_report_media_append_only BEFORE UPDATE OR DELETE ON condition_report_media
      FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
      INSERT INTO permissions (name, description) VALUES
        ('condition_report.create', 'Create a condition report for an assigned task'),
        ('condition_report.read', 'Read condition reports within the caller scope')
      ON CONFLICT (name) DO NOTHING;
      INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
      WHERE (r.name = 'EMPLOYEE' AND p.name IN ('condition_report.create', 'condition_report.read'))
        OR (r.name = 'ADMIN' AND p.name = 'condition_report.read')
      ON CONFLICT DO NOTHING
    `);
  }

  async down(): Promise<void> {
    throw new Error('Condition inspection evidence is forward-only');
  }
}
