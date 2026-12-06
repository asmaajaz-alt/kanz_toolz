import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initialSchemaSql, splitSchemaStatements } from './initial-schema.sql';
import {
  schemaIntegrityDownSql,
  schemaIntegritySql,
} from './schema-integrity.sql';

describe('schema integrity migration', () => {
  const statements = splitSchemaStatements(schemaIntegritySql);
  const downStatements = splitSchemaStatements(schemaIntegrityDownSql);

  it('keeps the correction separate from the initial migration', () => {
    expect(initialSchemaSql).not.toContain('unit_blocks_one_per_order_item');
    expect(initialSchemaSql).not.toContain('QUALITY_CHECK_BLOCKED');
    expect(initialSchemaSql).not.toContain('order_items_require_booking_block');
    expect(schemaIntegritySql).toContain('unit_blocks_one_per_order_item');
    expect(statements.every((statement) => !statement.includes('-- @@statement'))).toBe(
      true,
    );
    expect(downStatements.length).toBeGreaterThan(20);
  });

  it('registers both migrations in application and CLI configuration', () => {
    const databaseModule = readFileSync(
      join(__dirname, '..', 'database.module.ts'),
      'utf8',
    );
    const dataSource = readFileSync(
      join(__dirname, '..', 'data-source.ts'),
      'utf8',
    );
    for (const source of [databaseModule, dataSource]) {
      expect(source).toContain('InitialSchema1735689600000');
      expect(source).toContain('SchemaIntegrity1735776000000');
      expect(source.indexOf('InitialSchema1735689600000')).toBeLessThan(
        source.indexOf('SchemaIntegrity1735776000000'),
      );
      expect(source).toContain('synchronize: false');
    }
    expect(databaseModule).toContain('migrationsRun: false');
  });

  it('enforces the approved inspection, payout, cash, booking, and delivery invariants', () => {
    expect(schemaIntegritySql).toContain(
      "blocked_period = tstzrange(NEW.rental_start, NEW.rental_end, '[)')",
    );
    expect(schemaIntegritySql).toContain(
      'UNIT_BLOCK: an order booking cannot be deleted',
    );
    expect(schemaIntegritySql).toContain(
      'QUALITY_CHECK_BLOCKED: every unit needs PRE_DELIVERY, RETURN, and an insurance decision',
    );
    expect(schemaIntegritySql).toContain('INSURANCE_DECISION: evidence is required');
    expect(schemaIntegritySql).toContain(
      'INSURANCE_SETTLEMENT: amount must equal the order item insurance amount',
    );
    expect(schemaIntegritySql).toContain(
      'LEDGER: a GOOD settlement can only be refunded',
    );
    expect(schemaIntegritySql).toContain(
      'LEDGER: a NOT_GOOD settlement can only be retained',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_ITEM: item provider and order must match the payout',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_ITEM: amount must equal the provider amount',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_AMOUNT: payout amount must equal the sum of its items',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_STATUS: PAID is allowed only from APPROVED or PROCESSING',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_STATUS: PAID requires exactly one provider payout ledger entry',
    );
    expect(schemaIntegritySql).toContain(
      'PAYOUT_CONFIRMATION: bank transfer must be confirmed by an ADMIN',
    );
    expect(schemaIntegritySql).toContain(
      'ORDER_CLOSE_BLOCKED: every provider payout must be paid and confirmed',
    );
    expect(schemaIntegritySql).toContain(
      'PAYMENT: amount must equal the order total',
    );
    expect(schemaIntegritySql).toContain(
      'CASH_REMITTANCE: delivery task must belong to the payment order',
    );
    expect(schemaIntegritySql).toContain(
      'CASH_REMITTANCE: every delivery task on the order must be assigned to the collecting employee',
    );
    expect(schemaIntegritySql).toContain(
      'DELIVERY_TASK: all client deliveries for an order use one employee',
    );
    expect(schemaIntegritySql).toContain(
      'ORDER_ITEM_TASKS: exactly four delivery tasks are required',
    );
    expect(schemaIntegritySql).toContain(
      'TECHNICIAN: the reservation fee must match the order',
    );
    expect(schemaIntegritySql).toContain(
      'DELIVERY_ZONE: an order has exactly one delivery address',
    );
    expect(schemaIntegritySql).toContain(
      'DELIVERY_ZONE: the order fee must match the active zone fee',
    );
    expect(schemaIntegritySql).not.toContain('order_extensions');
    expect(schemaIntegritySql).not.toContain('discount');
  });
});
