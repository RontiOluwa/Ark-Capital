import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { demoPassword, financings, organizations, principalRepayments, transactions } from './demo-data.mjs';

const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const url = status.API_URL;
const publishableKey = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
const adminKey = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;

if (!url || !publishableKey || !adminKey || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('Start the local Supabase project before setting up demo accounts.');
}

const admin = createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });

function writeLocalConfig(path, content) {
  try {
    writeFileSync(path, content, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (readFileSync(path, 'utf8') !== content) {
      throw new Error(`Local configuration differs in ${path}. It was left untouched.`);
    }
  }
}

async function upsert(table, rows) {
  const { error } = await admin.from(table).upsert(rows);
  if (error) throw new Error(`Failed to seed ${table}: ${error.message}`);
}

async function listUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw new Error(`Could not list local accounts: ${error.message}`);
    users.push(...data.users);
    if (!data.nextPage) return users;
  }
}

await upsert('organizations', organizations.map(({ id, name, kind }) => ({ id, name, kind })));
const users = await listUsers();
let recordedBy;
for (const { id, email } of organizations) {
  if (!email) continue;
  const existing = users.find(user => user.email === email);
  const result = existing
    ? await admin.auth.admin.updateUserById(existing.id, { password: demoPassword, email_confirm: true })
    : await admin.auth.admin.createUser({ email, password: demoPassword, email_confirm: true });
  if (result.error) throw new Error(`Could not seed ${email}: ${result.error.message}`);
  if (id === organizations[0].id) recordedBy = result.data.user.id;
  await upsert('memberships', [{ user_id: result.data.user.id, organization_id: id }]);
}
await upsert('transactions', transactions);
await upsert('financings', financings);
const openingRepayments = await admin.from('principal_repayments').upsert(
  principalRepayments.map(row => ({ ...row, recorded_by: recordedBy })), { ignoreDuplicates: true },
);
if (openingRepayments.error) throw new Error(`Failed to seed repayments: ${openingRepayments.error.message}`);

const apiOrigin = 'http://127.0.0.1:3101';
const webOrigin = 'http://127.0.0.1:3100';
writeLocalConfig('apps/api/.env', [
  `SUPABASE_URL=${url}`,
  `SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  `WEB_ORIGIN=${webOrigin}`,
  'PORT=3101',
  '',
].join('\n'));
writeLocalConfig('apps/web/.env.local', [
  `NEXT_PUBLIC_SUPABASE_URL=${url}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  `NEXT_PUBLIC_API_URL=${apiOrigin}`,
  '',
].join('\n'));
console.log('Local Prudent demo accounts and transactions are ready.');
