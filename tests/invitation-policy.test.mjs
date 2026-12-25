import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateEmbeddedDatabase } from './helpers/embedded-database.mjs';

test('invitation claims reject expired and replayed links and bind membership to the invited identity', async context => {
  const db = await migrateEmbeddedDatabase(context);
  const organization = '10000000-0000-4000-8000-000000000001';
  const invitedUser = '10000000-0000-4000-8000-000000000002';
  const wrongUser = '10000000-0000-4000-8000-000000000003';
  const claim = '10000000-0000-4000-8000-000000000004';
  const anotherClaim = '10000000-0000-4000-8000-000000000005';
  const token = 'a'.repeat(64);
  const email = 'invited@prudent.example';

  await db.exec('set role service_role');
  await db.query(`select public.prepare_organization_invite(
    $1,'investor','Test investor',null,null,$2,$3
  )`, [organization, email, token]);
  const getClaim = id => db.query('select * from public.claim_organization_invite($1,$2)', [token, id]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select token_digest from public.organization_invitations'), { code: '42501' });
  await assert.rejects(getClaim(claim), { code: '42501' });

  await db.exec('set role service_role');
  await db.query("update public.organization_invitations set expires_at = now() - interval '1 second'");
  assert.deepEqual((await getClaim(claim)).rows, []);
  await db.query("update public.organization_invitations set expires_at = now() + interval '1 hour'");
  assert.equal((await getClaim(claim)).rows[0].email, email);
  assert.deepEqual((await getClaim(anotherClaim)).rows, []);

  await db.exec('reset role');
  await db.query('insert into auth.users(id,email,raw_app_meta_data) values ($1,$2,$3), ($4,$5,$6)', [
    invitedUser, email, { prudent_invitation_id: organization },
    wrongUser, 'another@prudent.example', { prudent_invitation_id: organization },
  ]);
  await db.exec('set role service_role');
  const complete = async user => (await db.query('select public.complete_organization_invite($1,$2) as accepted',
    [claim, user])).rows[0].accepted;
  assert.equal(await complete(wrongUser), false);
  assert.equal(await complete(invitedUser), true);
  assert.equal(await complete(invitedUser), false);
  assert.deepEqual((await getClaim(anotherClaim)).rows, []);
  assert.deepEqual((await db.query('select user_id, organization_id from public.memberships')).rows,
    [{ user_id: invitedUser, organization_id: organization }]);
});
