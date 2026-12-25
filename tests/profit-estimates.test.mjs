import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateEmbeddedDatabase } from './helpers/embedded-database.mjs';

test('profit estimates round to kobo, represent losses and preserve a null margin at zero revenue', async context => {
  const db = await migrateEmbeddedDatabase(context);
  const staff = '10000000-0000-4000-8000-000000000001';
  const investee = '10000000-0000-4000-8000-000000000002';
  const user = '10000000-0000-4000-8000-000000000003';
  const id = '10000000-0000-4000-8000-000000000004';
  await db.query("insert into public.organizations(id,name,kind) values ($1,'Prudent','staff'),($2,'Test business','investee')",[staff,investee]);
  await db.query('insert into auth.users(id) values ($1)',[user]);
  await db.query('insert into public.memberships(user_id,organization_id) values ($1,$2)',[user,staff]);
  await db.query("insert into public.transactions(id,name,commodity,investee_id) values ($1,'Test','Gold',$2)",[id,investee]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
  const save = (quantity,price,cost) => db.query('select public.save_transaction_profit_assumptions($1,$2,$3,$4)',[id,quantity,price,cost]);
  const summary = async () => (await db.query(
    'select projected_revenue_kobo, projected_profit_kobo, margin_pct from public.transaction_profit_estimates',
  )).rows[0];
  await save('1.005',100,150);
  assert.deepEqual(await summary(),{projected_revenue_kobo:'101',projected_profit_kobo:'-49',margin_pct:'-48.51'});
  await save('1',0,150);
  assert.deepEqual(await summary(),{projected_revenue_kobo:'0',projected_profit_kobo:'-150',margin_pct:null});
  await db.query("select set_config('request.jwt.claim.sub','',false)");
  assert.equal(await summary(),undefined);
  await assert.rejects(save('1',0,0),{code:'42501'});
});
