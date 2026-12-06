import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  initialSchemaDownSql,
  initialSchemaSql,
  splitSchemaStatements,
} from './initial-schema.sql';

function entitySource(): string {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        if (entry !== 'node_modules' && entry !== 'dist') {
          walk(path);
        }
        continue;
      }
      if (path.endsWith('.entity.ts') || path.endsWith('.entities.ts')) {
        files.push(readFileSync(path, 'utf8'));
      }
    }
  };
  walk(join(__dirname, '..', '..'));
  return files.join('\n');
}

describe('initial schema', () => {
  const statements = splitSchemaStatements(initialSchemaSql);

  it('splits into executable statements', () => {
    expect(statements.length).toBeGreaterThan(40);
    expect(
      statements.every((statement) => !statement.includes('-- @@statement')),
    ).toBe(true);
  });

  it('stores money as numeric and blocks overlapping unit bookings', () => {
    expect(initialSchemaSql).toContain('numeric(12,2)');
    expect(initialSchemaSql).not.toMatch(/\b(float|double precision|real)\b/i);
    expect(initialSchemaSql).toContain('CREATE EXTENSION IF NOT EXISTS btree_gist');
    expect(initialSchemaSql).toContain(
      'EXCLUDE USING gist (unit_id WITH =, blocked_period WITH &&)',
    );
  });

  it('encodes the approved inspection, payout, delivery, and exclusion rules', () => {
    expect(initialSchemaSql).toContain(
      "CREATE TYPE inspection_stage AS ENUM ('PRE_DELIVERY', 'RETURN')",
    );
    expect(initialSchemaSql).toContain('decision_reason text NOT NULL');
    expect(initialSchemaSql).toContain(
      "CREATE TYPE insurance_decision AS ENUM ('GOOD', 'NOT_GOOD')",
    );
    expect(initialSchemaSql).not.toContain('UNDER_REVIEW');
    expect(initialSchemaSql).toContain('payments_one_checkout_per_order');
    expect(initialSchemaSql).toContain('carts_one_active_per_user');
    expect(initialSchemaSql).toContain('cart_lines_one_technician_request');
    expect(initialSchemaSql).toContain('order_tasks_exactly_four');
    expect(initialSchemaSql).toContain('order_items_exactly_four');
    expect(initialSchemaSql).toContain('prevent_premature_order_close');
    expect(initialSchemaSql).toContain('ledger_entries_append_only');
    expect(initialSchemaSql).not.toContain('order_extensions');
    expect(initialSchemaSql).not.toContain('discount');
    expect(initialSchemaDownSql).toContain('DROP TABLE IF EXISTS');
  });

  it('maps every created table to an entity', () => {
    const tables = [...initialSchemaSql.matchAll(/CREATE TABLE (\w+)/g)].map(
      (match) => match[1],
    );
    const source = entitySource();
    expect(tables.length).toBeGreaterThan(40);
    const removedByLaterMigrations = ['providers', 'category_requests'];
    for (const table of tables.filter((name) => !removedByLaterMigrations.includes(name))) {
      expect(source).toContain(`name: '${table}'`);
    }
    expect(source).not.toContain("name: 'providers'");
    expect(source).not.toContain("name: 'category_requests'");
  });
});
