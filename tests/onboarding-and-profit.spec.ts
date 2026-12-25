import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { demoPassword, organizations } from '../scripts/demo-data.mjs';

test('staff invite both parties, who activate their accounts and see only their assigned estimate', async ({ page, browser, request }) => {
  test.setTimeout(90_000);
  process.loadEnvFile('apps/api/.env');
  const api = 'http://127.0.0.1:3101';
  const mailpit = 'http://127.0.0.1:55424';
  const suffix = randomUUID().slice(0, 8);
  const password = `Prudent-QA-${randomUUID()}`;

  async function headersFor(email: string, pass: string) {
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({ email, password: pass });
    if (error) throw error;
    return { Authorization: `Bearer ${data.session.access_token}` };
  }

  await page.goto('/investors');
  await page.getByLabel('Email', { exact: true }).fill(organizations[0].email!);
  await page.getByLabel('Password', { exact: true }).fill(demoPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const staff = await headersFor(organizations[0].email!, demoPassword);
  const unrelated = await headersFor(organizations[2].email!, demoPassword);

  async function add(kind: 'investor' | 'investee') {
    await page.goto(kind === 'investor' ? '/investors' : '/investees');
    const name = `QA invitation ${kind} ${suffix}`;
    const email = `${kind}-${suffix}@prudent.example`;
    await page.getByRole('button', { name: `Add ${kind}`, exact: true }).click();
    await page.getByLabel(kind === 'investor' ? 'Investor name' : 'Business name').fill(name);
    await page.getByLabel('Contact email').fill(email);
    await page.getByRole('button', { name: 'Create and send invitation' }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(page.getByText('Invitation sent', { exact: true })).toBeVisible();

    let link = '';
    await expect.poll(async () => {
      const messages = await (await request.get(`${mailpit}/api/v1/messages`)).json();
      const message = messages.messages.find(row => row.Subject === 'Set up your Prudent Monitoring account'
        && row.To.some(recipient => recipient.Address === email));
      if (!message) return false;
      const body = await (await request.get(`${mailpit}/api/v1/message/${message.ID}`)).json();
      link = body.Text.match(/http:\/\/127\.0\.0\.1:3100\/accept-invitation#[A-Za-z0-9_-]{43}/)?.[0] ?? '';
      return !!link;
    }).toBe(true);

    const contact = await browser.newPage();
    try {
      await contact.goto(link);
      await contact.getByLabel('Password', { exact: true }).fill(password);
      await contact.getByLabel('Confirm password', { exact: true }).fill('mismatched-password');
      await contact.getByRole('button', { name: 'Activate account' }).click();
      await expect(contact.getByRole('alert').filter({ hasText: 'The two passwords must match.' })).toBeVisible();
      await contact.getByLabel('Confirm password', { exact: true }).fill(password);
      await contact.getByRole('button', { name: 'Activate account' }).click();
      await expect(contact.getByRole('heading', { name: 'Your account is ready' })).toBeVisible();
      await contact.getByRole('link', { name: 'Go to sign in' }).click();
      await contact.getByLabel('Email', { exact: true }).fill(email);
      await contact.getByLabel('Password', { exact: true }).fill(password);
      await contact.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(contact.getByRole('heading', {
        name: kind === 'investor' ? 'Investment overview' : 'Transaction overview', exact: true,
      })).toBeVisible();
    } finally {
      await contact.close();
    }
    const replay = await request.post(`${api}/invitations/accept`, { data: { token: new URL(link).hash.slice(1), password } });
    expect(replay.status()).toBe(400);
    await page.reload();
    await expect(page.getByText('Account activated', { exact: true })).toBeVisible();
    const id = new URL(page.url()).pathname.split('/').at(-1);
    return { id, email, headers: await headersFor(email, password) };
  }

  const investor = await add('investor');
  const investee = await add('investee');
  expect((await request.post(`${api}/invitations`, { headers: investor.headers, data: {} })).status()).toBe(403);
  const transactionId = randomUUID();
  const transaction = await request.post(`${api}/transactions`, {
    headers: staff, data: {
      id: transactionId, name: `QA profit estimate ${suffix}`, commodity: 'Sesame',
      investorId: investor.id, investeeId: investee.id, capitalNaira: '100000000',
      targetTonnes: '80', thresholdPct: '10', milestones: [{ title: 'Procure sesame', dueDate: '2027-03-10' }],
    },
  });
  expect(transaction.status()).toBe(201);

  await page.goto(`/transactions/${transactionId}`);
  await page.getByRole('button', { name: 'Add estimate' }).click();
  await page.getByLabel('Expected tonnes sold').fill('80');
  await page.getByLabel('Expected selling price per tonne (₦)').fill('1500000');
  await page.getByLabel('Total attributable costs (₦)').fill('100000000');
  await page.getByRole('button', { name: 'Save estimate' }).click();
  const panel = page.getByRole('region', { name: 'Estimated profit and loss' });
  await expect(panel.getByText('₦120,000,000.00')).toBeVisible();
  await expect(panel.getByText('₦20,000,000.00')).toBeVisible();
  await expect(panel.getByText('16.67%')).toBeVisible();

  const estimateUrl = `${api}/transactions/${transactionId}/profit-estimate`;
  for (const headers of [investor.headers, investee.headers]) {
    const estimate = await request.get(estimateUrl, { headers });
    expect(estimate.status()).toBe(200);
    expect((await estimate.json()).estimate).toMatchObject({
      projected_revenue_kobo: '12000000000', projected_profit_kobo: '2000000000', margin_pct: '16.67',
    });
    expect((await request.put(estimateUrl, { headers, data: { quantity: '1', price: '0', cost: '0' } })).status()).toBe(403);
  }
  expect((await request.get(estimateUrl, { headers: unrelated })).status()).toBe(404);
});
