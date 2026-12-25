import assert from 'node:assert/strict';
import test from 'node:test';
import { organizations, transactions } from '../scripts/demo-data.mjs';
import { migrateEmbeddedDatabase } from './helpers/embedded-database.mjs';

test('publication detects shortfalls at the configured threshold and stays idempotent', async context => {
  const db = await migrateEmbeddedDatabase(context);
  const [staff] = organizations;
  const investee = organizations[3];
  const alpha = transactions[0];
  const userId = '30000000-0000-4000-8000-000000000001';
  await db.query('insert into public.organizations (id, name, kind) values ($1, $2, $3), ($4, $5, $6)',
    [staff.id, staff.name, staff.kind, investee.id, investee.name, investee.kind]);
  await db.query('insert into auth.users (id) values ($1)', [userId]);
  await db.query('insert into public.memberships (user_id, organization_id) values ($1, $2)', [userId, staff.id]);
  await db.query(`insert into public.transactions
    (id, name, commodity, investee_id, procurement_target_tonnes, deviation_threshold_pct)
    values ($1, $2, $3, $4, 100, 10)`, [alpha.id, alpha.name, alpha.commodity, investee.id]);

  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
  const cases = [
    { actual: '100.000', alerts: [] },
    { actual: '90.001', alerts: [] },
    { actual: '90.000', alerts: [{ shortfall: '10.00' }] },
    { actual: '80.000', alerts: [{ shortfall: '20.00' }] },
  ];
  for (const { actual, alerts } of cases) {
    const { rows: [{ id }] } = await db.query(
      "select public.save_monitoring_draft($1, null, 'Inspection complete', $2) as id", [alpha.id, actual],
    );
    const advance = action => db.query('select public.advance_monitoring_report($1, $2, $3)', [alpha.id, id, action]);
    const readAlerts = async () => (await db.query(
      'select shortfall_pct::text as shortfall from public.monitoring_alerts where report_id = $1', [id],
    )).rows;

    assert.deepEqual(await readAlerts(), []);
    await advance('verify');
    assert.deepEqual(await readAlerts(), []);
    await advance('publish');
    assert.deepEqual(await readAlerts(), alerts, `Actual quantity: ${actual} tonnes`);
    await advance('publish');
    assert.deepEqual(await readAlerts(), alerts);
  }

  for (const [tonnes, additional, total, shortage] of [
    [10, true, 90, '10.00'],
    [10, true, 100, null],
    [95, false, 95, null],
  ]) {
    const { rows: [{ id }] } = await db.query(
      "select public.save_monitoring_procurement_draft($1, null, 'Follow-up inspection', $2, $3, null) as id",
      [alpha.id, tonnes, additional],
    );
    for (const action of ['verify', 'publish']) {
      await db.query('select public.advance_monitoring_report($1, $2, $3)', [alpha.id, id, action]);
    }
    assert.deepEqual((await db.query(`
      select r.actual_tonnes::float8 as total, r.additional_tonnes::float8 as added, a.shortfall_pct::text as shortage
      from public.monitoring_reports r left join public.monitoring_alerts a on a.report_id = r.id
      where r.id = $1
    `, [id])).rows, [{ total, added: additional ? tonnes : null, shortage }]);
  }
});
