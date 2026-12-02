import { DataSource } from 'typeorm';
import { assertDevelopmentSeedTarget, businessDevelopmentAccounts, developmentAccounts, seedDevelopmentAccounts } from './development-accounts';

const fixture = (number: number) => `d3100000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const developmentBusinessIds = {
  categoryId: fixture(1), productId: fixture(11), variantId: fixture(21), secondVariantId: fixture(22),
  unitId: fixture(101), unitId2: fixture(102), secondUnitId: fixture(105),
  pendingUnitId: fixture(109), unreceivedUnitId: fixture(110), inactiveUnitId: fixture(111),
  packageId: fixture(201), packageItemId: fixture(211), customPackageId: fixture(202), customPackageItemId: fixture(213),
  zoneId: fixture(301), companyLocationId: fixture(321), addressId: fixture(331), secondAddressId: fixture(332),
  outsideAddressId: fixture(333), requestId: fixture(351), technicianId: fixture(361), secondTechnicianId: fixture(362),
};

export async function seedDevelopmentBusiness(source: DataSource, env: NodeJS.ProcessEnv) {
  assertDevelopmentSeedTarget(source, env);
  const accounts = await seedDevelopmentAccounts(source, env, [...developmentAccounts, ...businessDevelopmentAccounts]);
  const rows = await source.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock($1, $2)', [1952540516, 1]);
    let inserted = 0;
    async function add(table: string, columns: readonly string[], entries: readonly (readonly unknown[])[]) {
      const values = entries.flat();
      const placeholders = entries.map((entry, index) =>
        '(' + entry.map((_, column) => '$' + (index * columns.length + column + 1)).join(',') + ')');
      const result = await manager.query<Array<{ id: string }>>(
        `INSERT INTO ${table} (${columns.join(',')}) VALUES ${placeholders.join(',')} ON CONFLICT (id) DO NOTHING RETURNING id`, values,
      );
      inserted += result.length;
    }
    const [client, , admin] = developmentAccounts;
    const [secondClient, firstOwner, secondOwner, , secondTechnician] = businessDevelopmentAccounts;
    const now = new Date();
    await add('categories', ['id', 'name', 'slug', 'is_active'], [
      [fixture(1), 'Fixture Power Tools', 'fixture-power-tools', true],
      [fixture(2), 'Fixture Access Equipment', 'fixture-access-equipment', true],
      [fixture(3), 'Fixture Inactive Category', 'fixture-inactive-category', false],
    ]);
    await add('products', ['id', 'category_id', 'name', 'is_active'], [
      [fixture(11), fixture(1), 'Fixture Rotary Drill', true],
      [fixture(12), fixture(2), 'Fixture Folding Ladder', true],
      [fixture(13), fixture(1), 'Fixture Inactive Saw', false],
    ]);
    await add('product_variants', ['id', 'product_id', 'name', 'sku', 'is_active'], [
      [fixture(21), fixture(11), 'Fixture 18V Drill', 'FIXTURE-DRILL-18', true],
      [fixture(22), fixture(12), 'Fixture 3m Ladder', 'FIXTURE-LADDER-3', true],
      [fixture(23), fixture(11), 'Fixture 12V Drill', 'FIXTURE-DRILL-12', false],
    ]);
    await add('insurance_policies', ['id', 'variant_id', 'insurance_amount'], [
      [fixture(31), fixture(21), '25.00'], [fixture(32), fixture(22), '35.00'],
    ]);
    await add('units', ['id', 'owner_user_id', 'variant_id', 'title', 'rental_price', 'approval_status', 'shipment_status',
      'operational_status', 'ownership_type', 'reviewed_by', 'reviewed_at', 'company_received_at', 'company_received_by'], [
      ...Array.from({ length: 8 }, (_, index) => {
        const owner = index === 7 ? null : index % 2 ? secondOwner.id : firstOwner.id;
        return [fixture(101 + index), owner, fixture(index < 4 ? 21 : 22), 'Fixture rental unit ' + (index + 1),
          index < 4 ? '100.05' : '160.00', 'APPROVED', 'RECEIVED', 'ACTIVE', owner ? 'PROVIDER_OWNED' : 'COMPANY_OWNED',
          admin.id, now, now, admin.id];
      }),
      [fixture(109), firstOwner.id, fixture(21), 'Fixture awaiting review', '100.05', 'PENDING_REVIEW',
        'NOT_APPROVED', 'ACTIVE', 'PROVIDER_OWNED', null, null, null, null],
      [fixture(110), firstOwner.id, fixture(21), 'Fixture awaiting receipt', '100.05', 'APPROVED',
        'PENDING_SHIPMENT', 'ACTIVE', 'PROVIDER_OWNED', admin.id, now, null, null],
      [fixture(111), secondOwner.id, fixture(21), 'Fixture inactive stock', '100.05', 'APPROVED',
        'RECEIVED', 'UNAVAILABLE', 'PROVIDER_OWNED', admin.id, now, now, admin.id],
      [fixture(112), firstOwner.id, fixture(21), 'Fixture rejected stock', '100.05', 'REJECTED',
        'NOT_APPROVED', 'ACTIVE', 'PROVIDER_OWNED', admin.id, now, null, null],
    ]);
    await add('packages', ['id', 'name', 'package_type', 'created_by'], [
      [fixture(201), 'Fixture Curated Workshop', 'CURATED', admin.id],
      [fixture(202), 'Fixture Client Custom Kit', 'CUSTOM', client.id],
    ]);
    await add('package_items', ['id', 'package_id', 'variant_id', 'quantity'], [
      [fixture(211), fixture(201), fixture(21), 2], [fixture(212), fixture(201), fixture(22), 1],
      [fixture(213), fixture(202), fixture(22), 2],
    ]);
    await add('delivery_zones', ['id', 'name', 'city', 'delivery_fee', 'is_active'], [
      [fixture(301), 'Fixture Central Zone', 'Fixture City', '20.00', true],
      [fixture(302), 'Fixture North Zone', 'Fixture City', '35.00', true],
      [fixture(303), 'Fixture Archived Zone', 'Fixture City', '50.00', false],
    ]);
    await add('delivery_zone_areas', ['id', 'delivery_zone_id', 'city', 'area'], [
      [fixture(311), fixture(301), 'Fixture City', 'Central'],
      [fixture(312), fixture(302), 'Fixture City', 'North'],
      [fixture(313), fixture(303), 'Fixture City', 'Archive'],
    ]);
    await add('company_locations', ['id', 'name', 'city', 'area', 'street'], [
      [fixture(321), 'Fixture Company Depot', 'Fixture City', 'Central', '100 Test Depot Road'],
    ]);
    await add('addresses', ['id', 'user_id', 'label', 'city', 'area', 'street'], [
      [fixture(331), client.id, 'Fixture Central Client', 'Fixture City', 'Central', '17 Example Lane'],
      [fixture(332), secondClient.id, 'Fixture North Client', 'Fixture City', 'North', '25 Example Lane'],
      [fixture(333), client.id, 'Fixture Outside Coverage', 'Fixture City', 'Unmapped', '35 Example Lane'],
    ]);
    await add('publication_requests', ['id', 'requested_by', 'title', 'rental_price', 'condition_grade'], [
      [fixture(351), firstOwner.id, 'Fixture publication for review', '120.00', 'GOOD'],
      [fixture(352), secondOwner.id, 'Fixture publication for rejection', '130.00', 'GOOD'],
    ]);
    const technicians = await manager.query<Array<{ id: string }>>(`
      INSERT INTO technicians (id, employee_id, full_name)
      SELECT f.id::uuid, e.id, f.name FROM (VALUES ($1,$2,$3),($4,$5,$6)) f(id,user_id,name)
      JOIN employees e ON e.user_id = f.user_id::uuid ON CONFLICT (id) DO NOTHING RETURNING technicians.id
    `, [fixture(361), developmentAccounts[4].id, 'Fixture Technician One', fixture(362), secondTechnician.id, 'Fixture Technician Two']);
    const fees = await manager.query<Array<{ id: string }>>(`
      INSERT INTO technician_fee_settings(id, fee) SELECT $1, 45
      WHERE NOT EXISTS (SELECT 1 FROM technician_fee_settings WHERE is_active)
      ON CONFLICT (id) DO NOTHING RETURNING id
    `, [fixture(371)]);
    return inserted + technicians.length + fees.length;
  });
  return { accounts, rows };
}

