import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { AppDataSource } from '../data-source';

const migrationClasses = Object.values(AppDataSource.options.migrations ?? {});
const baseline = migrationClasses.slice(0, 7);

async function withDisposableDatabase(
  migrations: typeof migrationClasses,
  verify: (source: DataSource) => Promise<void>,
): Promise<void> {
  const database = 'kanz_migration_test_' + randomBytes(8).toString('hex');
  const admin = new Client({
    host: '127.0.0.1',
    port: Number(process.env.DATABASE_PORT ?? 5432),
    user: process.env.DATABASE_USER ?? 'postgres',
    password: process.env.DATABASE_PASSWORD,
    database: 'postgres',
  });
  const source = new DataSource({
    type: 'postgres',
    port: Number(process.env.DATABASE_PORT ?? 5432),
    username: process.env.DATABASE_USER ?? 'postgres',
    password: process.env.DATABASE_PASSWORD,
    synchronize: false,
    host: '127.0.0.1',
    database,
    migrations,
  });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    await source.initialize();
    await verify(source);
  } finally {
    try {
      if (source.isInitialized) await source.destroy();
      if (created) await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    } finally {
      await admin.end();
    }
  }
}

async function insertedId(
  source: DataSource,
  sql: string,
  params: unknown[] = [],
): Promise<string> {
  const [{ id }] = await source.query<Array<{ id: string }>>(sql + ' RETURNING id', params);
  return id;
}

describe('PostgreSQL migration chain (e2e)', () => {
  jest.setTimeout(60_000);

  it('installs the full schema and can rerun safely', async () => {
    await withDisposableDatabase(migrationClasses, async (source) => {
      expect((await source.runMigrations()).map(({ name }) => name)).toEqual(
        source.migrations.map(({ name }) => name),
      );
      expect(await source.showMigrations()).toBe(false);
      expect(await source.runMigrations()).toEqual([]);
      await source.undoLastMigration();
      expect(await source.query("SELECT to_regclass('activity_logs') AS logs")).toEqual([{ logs: null }]);
      await source.undoLastMigration();
      expect(await source.query("SELECT to_regprocedure('verified_supplier_payout_collection(uuid)') AS verifier"))
        .toEqual([{ verifier: null }]);
      await source.undoLastMigration();
      expect(await source.query("SELECT to_regclass('technician_failed_fee_decisions') AS decisions")).toEqual([{ decisions: null }]);
      await source.undoLastMigration();
      expect(await source.query("SELECT to_regclass('technician_visit_evidence') AS evidence")).toEqual([{ evidence: null }]);
      expect((await source.runMigrations()).map(({ name }) => name))
        .toEqual(['TechnicianVisits1920000000000', 'FailedTechnicianVisits1930000000000', 'SupplierPayoutObligations1940000000000', 'ActivityLogsAndDeviceTokens1950000000000']);
      expect(await source.query(
        `SELECT to_regclass('providers') IS NULL AS providers_removed,
                to_regclass('publication_requests') IS NOT NULL AS publications,
                to_regclass('publication_request_media') IS NOT NULL AS publication_media,
                to_regclass('password_reset_grants') IS NOT NULL AS reset_grants,
                to_regclass('otp_challenges') IS NOT NULL AS otp_challenges,
                to_regclass('refresh_tokens') IS NOT NULL AS refresh_tokens`,
      )).toEqual([{
        providers_removed: true, publications: true, publication_media: true,
        reset_grants: true, otp_challenges: true, refresh_tokens: true,
      }]);
      expect(await source.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'outbox_events'
           AND column_name IN ('attempts', 'locked_until', 'next_attempt_at', 'failed_at')
         ORDER BY column_name`,
      )).toEqual(['attempts', 'failed_at', 'locked_until', 'next_attempt_at'].map(
        (column_name) => ({ column_name }),
      ));
    });
  });

  it('rolls back a blocked seven-migration upgrade, then preserves data and relationships on retry', async () => {
    await withDisposableDatabase(baseline, async (source) => {
      expect(await source.runMigrations()).toHaveLength(7);
      const user = await insertedId(source,
        "INSERT INTO users (full_name, phone, password_hash) VALUES ('Fixture Owner', '+12025550992', 'fixture')");
      const provider = await insertedId(source,
        `INSERT INTO providers (user_id, business_name, description, city)
         VALUES ($1, 'Fixture business', 'Fixture description', 'Fixture city')`, [user]);
      const refresh = await insertedId(source,
        `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
         VALUES ($1, repeat('a', 64), gen_random_uuid(), now() + interval '1 day')`, [user]);
      const resetGrant = await insertedId(source,
        `INSERT INTO password_reset_grants (user_id, token_hash, expires_at, created_at)
         VALUES ($1, repeat('b', 64), now() + interval '5 minutes', now())`, [user]);
      const challenge = await insertedId(source,
        `INSERT INTO otp_challenges (user_id, phone, purpose, code_hash, expires_at)
         VALUES ($1, '+12025550992', 'REGISTRATION', repeat('c', 64), now() + interval '5 minutes')`, [user]);
      const outbox = await insertedId(source,
        `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
         VALUES ('USER', $1, 'MIGRATION_FIXTURE', '{}'::jsonb)`, [user]);
      const employee = await insertedId(source,
        "INSERT INTO employees (user_id, employee_code) VALUES ($1, 'MIG-EMP')", [user]);
      const category = await insertedId(source,
        "INSERT INTO categories (name, slug) VALUES ('Migration tools', 'migration-tools')");
      const product = await insertedId(source,
        "INSERT INTO products (category_id, name) VALUES ($1, 'Fixture product')", [category]);
      const variant = await insertedId(source,
        "INSERT INTO product_variants (product_id, name) VALUES ($1, 'Fixture variant')", [product]);
      const unit = await insertedId(source,
        'INSERT INTO units (provider_id, variant_id, rental_price) VALUES ($1, $2, 20)', [provider, variant]);
      const request = await insertedId(source,
        "INSERT INTO category_requests (requested_by, name) VALUES ($1, 'Review fixture')", [user]);
      const cart = await insertedId(source, 'INSERT INTO carts (user_id) VALUES ($1)', [user]);
      const line = await insertedId(source, 'INSERT INTO cart_lines (cart_id) VALUES ($1)', [cart]);
      const item = await insertedId(source,
        'INSERT INTO cart_line_items (cart_line_id, variant_id, unit_id) VALUES ($1, $2, $3)', [line, variant, unit]);

      const upgrade = new DataSource({ ...source.options, migrations: migrationClasses });
      await upgrade.initialize();
      try {
        await expect(upgrade.runMigrations({ transaction: 'all' })).rejects.toThrow(
          'Legacy category_requests contains records',
        );
        expect(await source.query('SELECT count(*)::int AS count FROM migrations')).toEqual([{ count: 7 }]);
        expect(await source.query('SELECT user_id FROM providers WHERE id = $1', [provider])).toEqual([{ user_id: user }]);
        expect(await source.query('SELECT id FROM category_requests WHERE id = $1', [request])).toEqual([{ id: request }]);

        // Remove the disposable blocker after verifying rollback; the real migration never deletes it.
        await source.query('DELETE FROM category_requests WHERE id = $1', [request]);
        expect((await upgrade.runMigrations({ transaction: 'all' })).map(({ name }) => name)).toEqual(
          upgrade.migrations.slice(7).map(({ name }) => name),
        );
        expect(await upgrade.showMigrations()).toBe(false);
        expect(await source.query(
          'SELECT full_name, business_name, business_description, business_city, owner_verified FROM users WHERE id = $1',
          [user],
        )).toEqual([{
          full_name: 'Fixture Owner', business_name: 'Fixture business',
          business_description: 'Fixture description', business_city: 'Fixture city', owner_verified: false,
        }]);
        expect(await source.query('SELECT owner_user_id, variant_id FROM units WHERE id = $1', [unit])).toEqual([
          { owner_user_id: user, variant_id: variant },
        ]);
        expect(await source.query('SELECT id FROM refresh_tokens WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
          [refresh, user])).toEqual([{ id: refresh }]);
        expect(await source.query('SELECT id FROM password_reset_grants WHERE id = $1 AND user_id = $2 AND consumed_at IS NULL',
          [resetGrant, user])).toEqual([{ id: resetGrant }]);
        expect(await source.query('SELECT id FROM otp_challenges WHERE id = $1 AND user_id = $2 AND consumed_at IS NULL',
          [challenge, user])).toEqual([{ id: challenge }]);
        expect(await source.query('SELECT attempts FROM outbox_events WHERE id = $1 AND aggregate_id = $2',
          [outbox, user])).toEqual([{ attempts: 0 }]);
        expect(await source.query('SELECT user_id FROM employees WHERE id = $1', [employee])).toEqual([{ user_id: user }]);
        expect(await source.query('SELECT unit_id, quantity FROM cart_line_items WHERE id = $1', [item])).toEqual([
          { unit_id: unit, quantity: 1 },
        ]);
        await expect(source.query('UPDATE cart_line_items SET quantity = 2 WHERE id = $1', [item]))
          .rejects.toMatchObject({ code: '23514' });
        await expect(source.query('UPDATE cart_line_items SET unit_id = NULL WHERE id = $1', [item]))
          .rejects.toMatchObject({ code: '23502' });
        await expect(source.query('UPDATE units SET owner_user_id = $1 WHERE id = $2', [provider, unit]))
          .rejects.toMatchObject({ code: '23503' });
        const publication = await insertedId(source,
          "INSERT INTO publication_requests (requested_by, title, rental_price) VALUES ($1, 'Fixture listing', 20)", [user]);
        await expect(source.query(
          "UPDATE publication_requests SET status = 'APPROVED' WHERE id = $1", [publication],
        )).rejects.toMatchObject({ code: '23514' });
      } finally {
        await upgrade.destroy();
      }
    });
  });

  it('preserves populated legacy report and custody records without verifying receipt', async () => {
    await withDisposableDatabase(migrationClasses.filter((migration) => ![1850000000000, 1860000000000, 1870000000000, 1880000000000, 1890000000000, 1900000000000, 1910000000000, 1920000000000, 1930000000000, 1940000000000, 1950000000000]
      .some((timestamp) => (typeof migration === 'string' ? migration : migration.name).endsWith(String(timestamp)))), async (source) => {
      await source.runMigrations();
      const [legacy] = await source.query<Array<{ taskId: string; itemId: string; employeeId: string; userId: string; reportId: string; quoteId: string; cartLineId: string }>>(`
        WITH customer AS (
          INSERT INTO users (full_name,phone,password_hash) VALUES ('Legacy renter','+12025550993','fixture') RETURNING id
        ), employee_user AS (
          INSERT INTO users (full_name,phone,password_hash) VALUES ('Legacy employee','+12025550994','fixture') RETURNING id
        ), employee AS (
          INSERT INTO employees (user_id,employee_code) SELECT id,'LEGACY-REPORT' FROM employee_user RETURNING id
        ), category AS (
          INSERT INTO categories (name,slug) VALUES ('Legacy evidence','legacy-evidence') RETURNING id
        ), product AS (
          INSERT INTO products (category_id,name) SELECT id,'Legacy product' FROM category RETURNING id
        ), variant AS (
          INSERT INTO product_variants (product_id,name) SELECT id,'Legacy variant' FROM product RETURNING id
        ), unit AS (
          INSERT INTO units (owner_user_id,variant_id,rental_price)
          SELECT employee_user.id,variant.id,100 FROM employee_user CROSS JOIN variant RETURNING id, owner_user_id, variant_id
        ), zone AS (
          INSERT INTO delivery_zones(name,city,delivery_fee) VALUES ('Legacy Zone','Legacy City',0) RETURNING id
        ), zone_area AS (
          INSERT INTO delivery_zone_areas(delivery_zone_id,city,area) SELECT id,'Legacy City','Legacy Area' FROM zone
        ), address AS (
          INSERT INTO addresses(user_id,city,area) SELECT id,'Legacy City','Legacy Area' FROM customer RETURNING id
        ), cart AS (
          INSERT INTO carts(user_id,status) SELECT id,'ACTIVE' FROM customer RETURNING id
        ), cart_line AS (
          INSERT INTO cart_lines(cart_id,rental_start,rental_end,delivery_address_id)
          SELECT cart.id,now(),now()+interval '1 day',address.id FROM cart CROSS JOIN address RETURNING id
        ), quote AS (
          INSERT INTO checkout_quotes(user_id,cart_id,quote_token,rental_total,insurance_total,delivery_zone_id,delivery_fee,total_amount)
          SELECT customer.id,cart.id,'legacy-quote',100,0,zone.id,0,100 FROM customer CROSS JOIN cart CROSS JOIN zone RETURNING id
        ), quote_item AS (
          INSERT INTO quote_items(quote_id,cart_line_id,variant_id,unit_id,owner_user_id,rental_price,insurance_amount,owner_amount,platform_commission)
          SELECT quote.id,cart_line.id,unit.variant_id,unit.id,unit.owner_user_id,100,0,85,15 FROM quote CROSS JOIN cart_line CROSS JOIN unit
        ), booking AS (
          INSERT INTO orders (user_id,order_number,rental_total,insurance_total,delivery_zone_id,delivery_fee,total_amount)
          SELECT customer.id,'LEGACY-EVIDENCE',100,0,zone.id,0,100 FROM customer CROSS JOIN zone RETURNING id
        ), line AS (
          INSERT INTO order_lines (order_id,package_type,rental_start,rental_end,delivery_address_id)
          SELECT booking.id,'CUSTOM',now(),now()+interval '1 day',address.id FROM booking CROSS JOIN address
          RETURNING id,rental_start,rental_end
        ), item AS (
          INSERT INTO order_items (order_line_id,unit_id,owner_user_id,variant_id,rental_start,rental_end,
            rental_price,platform_commission,owner_amount,insurance_amount)
          SELECT line.id,unit.id,unit.owner_user_id,unit.variant_id,line.rental_start,line.rental_end,100,15,85,0
          FROM line CROSS JOIN unit RETURNING id,unit_id,rental_start,rental_end
        ), block AS (
          INSERT INTO unit_blocks(unit_id,order_item_id,blocked_period)
          SELECT unit_id,id,tstzrange(rental_start,rental_end,'[)') FROM item
        ), tasks AS (
          INSERT INTO order_tasks(order_item_id,task_type) SELECT item.id,t.kind FROM item
          CROSS JOIN (VALUES ('DELIVERY_TO_CLIENT'::task_type),('RETURN_PICKUP'::task_type)) AS t(kind) RETURNING id,task_type
        ), location AS (
          INSERT INTO company_locations(name,city,area,street) VALUES ('Legacy Depot','Legacy City','Legacy Area','Street') RETURNING id
        ), events AS (
          INSERT INTO return_unit_events(task_id,event_type,order_id,unit_id,employee_id,company_location_id)
          SELECT tasks.id,event.name,booking.id,item.unit_id,employee.id,location.id
          FROM tasks CROSS JOIN booking CROSS JOIN item CROSS JOIN employee CROSS JOIN location
          CROSS JOIN (VALUES ('PICKED_UP'),('IN_CUSTODY')) AS event(name) WHERE tasks.task_type = 'RETURN_PICKUP'
        ), report AS (
          INSERT INTO condition_reports(order_item_id,employee_id,stage,condition_grade,notes)
          SELECT item.id,employee.id,'PRE_DELIVERY','GOOD','Original legacy report' FROM item CROSS JOIN employee RETURNING id
        ) SELECT tasks.id AS "taskId",item.id AS "itemId",employee.id AS "employeeId",
               employee_user.id AS "userId",report.id AS "reportId", quote.id AS "quoteId", cart_line.id AS "cartLineId"
        FROM tasks CROSS JOIN item CROSS JOIN employee CROSS JOIN employee_user CROSS JOIN report CROSS JOIN quote CROSS JOIN cart_line
        WHERE tasks.task_type = 'RETURN_PICKUP'
      `);

      const current = new DataSource({ ...source.options, migrations: migrationClasses });
      await current.initialize();
      try {
        expect((await current.runMigrations()).map(({ name }) => name)).toEqual([
          'ReturnReceiptVerification1850000000000',
          'ConditionInspectionEvidence1860000000000',
          'ReturnInspectionIntegrity1870000000000',
          'InitialInspectionSettlement1880000000000',
          'OrderReturnLifecycle1890000000000',
          'CheckoutSnapshots1900000000000',
          'AutomaticOrderLifecycle1910000000000',
          'TechnicianVisits1920000000000',
          'FailedTechnicianVisits1930000000000',
          'SupplierPayoutObligations1940000000000',
          'ActivityLogsAndDeviceTokens1950000000000',
        ]);
        expect(await current.showMigrations()).toBe(false);
        await current.query('DELETE FROM cart_lines WHERE id = $1', [legacy.cartLineId]);
        expect(await current.query(`SELECT q.expires_at, qi.cart_line_id, qi.rental_price, qi.delivery_address_snapshot
          FROM checkout_quotes q JOIN quote_items qi ON qi.quote_id = q.id WHERE q.id = $1`, [legacy.quoteId]))
          .toEqual([{ expires_at: null, cart_line_id: legacy.cartLineId, rental_price: '100.00', delivery_address_snapshot: null }]);
        expect(await current.query('SELECT event_type, actor_user_id FROM return_unit_events WHERE task_id = $1 ORDER BY event_type',
          [legacy.taskId])).toEqual([{ event_type: 'IN_CUSTODY', actor_user_id: null },
          { event_type: 'PICKED_UP', actor_user_id: null }]);
        expect(await current.query('SELECT notes, actor_user_id, pickup_task_id FROM condition_reports WHERE id = $1',
          [legacy.reportId])).toEqual([{ notes: 'Original legacy report', actor_user_id: null, pickup_task_id: null }]);
        await expect(current.query(`INSERT INTO condition_reports
          (order_item_id,employee_id,stage,condition_grade,actor_user_id,pickup_task_id,insurance_decision)
          VALUES ($1,$2,'RETURN','GOOD',$3,$4,'GOOD')`, [legacy.itemId, legacy.employeeId, legacy.userId, legacy.taskId]))
          .rejects.toMatchObject({ code: '23503' });
      } finally {
        await current.destroy();
      }
    });
  });

  it('keeps already-upgraded databases at the current schema', async () => {
    const historicalChain = migrationClasses.filter((migration) => ![
      'PrepareLegacyProviderCopy1790000005000',
      'ProtectLegacyPublicationRequests1810000001000',
    ].includes(typeof migration === 'string' ? migration : migration.name));
    await withDisposableDatabase(baseline, async (source) => {
      await source.runMigrations();
      await source.query('ALTER TABLE providers ADD COLUMN is_verified boolean NOT NULL DEFAULT false');
      const legacy = new DataSource({ ...source.options, migrations: historicalChain });
      await legacy.initialize();
      try {
        await legacy.runMigrations();
      } finally {
        await legacy.destroy();
      }
      const current = new DataSource({ ...source.options, migrations: migrationClasses });
      await current.initialize();
      try {
        expect((await current.runMigrations()).map(({ name }) => name)).toEqual([
          'PrepareLegacyProviderCopy1790000005000',
          'ProtectLegacyPublicationRequests1810000001000',
        ]);
        expect(await current.showMigrations()).toBe(false);
      } finally {
        await current.destroy();
      }
    });
  });
});
