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
