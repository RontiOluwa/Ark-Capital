import assert from 'node:assert/strict';
import test from 'node:test';
import { financings, organizations, transactions } from '../scripts/demo-data.mjs';
import { migrateEmbeddedDatabase } from './helpers/embedded-database.mjs';

test('the checked-in PostgreSQL policy scopes transaction reads to the signed-in investor', async context => {
  const db = await migrateEmbeddedDatabase(context);
  for (const { id, name, kind } of organizations) {
    await db.query('insert into public.organizations (id, name, kind) values ($1, $2, $3)', [id, name, kind]);
  }
  for (const { id, name, commodity, investee_id } of transactions) {
    await db.query('insert into public.transactions (id, name, commodity, investee_id) values ($1, $2, $3, $4)',
      [id, name, commodity, investee_id]);
  }
  for (const { transaction_id, investor_id, capital_deployed_kobo } of financings) {
    await db.query('insert into public.financings (transaction_id, investor_id, capital_deployed_kobo) values ($1, $2, $3)',
      [transaction_id, investor_id, capital_deployed_kobo]);
  }

  const investorA = '30000000-0000-4000-8000-000000000001';
  const investorB = '30000000-0000-4000-8000-000000000002';
  await db.query('insert into auth.users (id) values ($1), ($2)', [investorA, investorB]);
  await db.query('insert into public.memberships (user_id, organization_id) values ($1, $2), ($3, $4)',
    [investorA, organizations[1].id, investorB, organizations[2].id]);

  const alphaQuery = 'select name from public.transactions where id = $1';
  const alphaId = transactions[0].id;
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [investorA]);
  assert.deepEqual((await db.query(alphaQuery, [alphaId])).rows, [{ name: 'Alpha Commodities' }]);

  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [investorB]);
  assert.deepEqual((await db.query(alphaQuery, [alphaId])).rows, []);
  assert.deepEqual((await db.query('select name from public.transactions')).rows, [{ name: 'Meridian Minerals' }]);
  await assert.rejects(db.query("update public.transactions set name = 'Changed'"), { code: '42501' });

  await db.exec('set role anon');
  await assert.rejects(db.query(alphaQuery, [alphaId]), { code: '42501' });
});
