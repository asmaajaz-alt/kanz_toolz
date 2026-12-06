import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnUnitEvidence1840000000000 implements MigrationInterface {
  name = 'ReturnUnitEvidence1840000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE return_unit_events (
        task_id uuid NOT NULL REFERENCES order_tasks(id) ON DELETE RESTRICT,
        event_type text NOT NULL CHECK (event_type IN ('PICKED_UP', 'MISSING', 'IN_CUSTODY')),
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
        employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
        company_location_id uuid NOT NULL REFERENCES company_locations(id) ON DELETE RESTRICT,
        occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
        pickup_event_type text GENERATED ALWAYS AS (
          CASE WHEN event_type = 'IN_CUSTODY' THEN 'PICKED_UP'::text END
        ) STORED,
        PRIMARY KEY (task_id, event_type),
        FOREIGN KEY (task_id, pickup_event_type) REFERENCES return_unit_events(task_id, event_type)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX return_unit_events_one_pickup_outcome
      ON return_unit_events (task_id) WHERE event_type IN ('PICKED_UP', 'MISSING')
    `);
    await queryRunner.query('CREATE INDEX return_unit_events_order_unit ON return_unit_events (order_id, unit_id)');
    await queryRunner.query(`
      CREATE TRIGGER return_unit_events_append_only BEFORE UPDATE OR DELETE ON return_unit_events
      FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation()
    `);
  }

  async down(): Promise<void> {
    throw new Error('Return custody evidence is forward-only');
  }
}
