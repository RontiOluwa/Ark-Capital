import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { demoPassword, organizations, transactions } from '../scripts/demo-data.mjs';

const alphaPath = `/transactions/${transactions[0].id}`;
const alphaApiUrl = `http://127.0.0.1:3101${alphaPath}`;

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(demoPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test('Investor A lists and opens their seeded Alpha transaction', async ({ page }) => {
  await page.goto('/');
  const password = page.getByLabel('Password', { exact: true });
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await signIn(page, organizations[1].email!);
  await expect(page.getByRole('heading', { name: 'Investment overview' })).toBeVisible();
  const chart = page.getByRole('list', { name: 'Repayment progress by investment' });
  await expect(chart).toContainText('100,000,000');
  await expect(chart).toContainText('Horizon Trading');
  for (const row of await chart.getByRole('listitem').all()) {
    const deployed = await row.getByText(/ deployed$/).innerText();
    const repaid = await row.getByText(/ repaid \(.*%\)$/).innerText();
    const deployedKobo = Number(deployed.split(' ')[0].replace(/[^0-9]/g, ''));
    const repaidKobo = Number(repaid.split(' ')[0].replace(/[^0-9]/g, ''));
    const share = Math.round(repaidKobo * 10000 / deployedKobo) / 100;
    expect(repaid).toContain(`(${share}%)`);
    await expect(row.locator('.repayment-bar > .repaid')).toHaveAttribute('style', `width: ${share}%;`);
  }
  const alpha = page.getByRole('link', { name: 'Alpha Commodities', exact: true });
  await expect(alpha).toBeVisible();
  await expect(page.getByRole('link', { name: 'Meridian Minerals' })).toHaveCount(0);
  const transactionResponse = page.waitForResponse(response => response.url() === alphaApiUrl);
  await alpha.click();
  expect((await transactionResponse).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Alpha Commodities' })).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: /^Sesame$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Alpha Commodities' })).toBeVisible();
});

test('Investor B sees their own portfolio and cannot open Alpha by URL', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await signIn(page, organizations[2].email!);
  await expect(page.getByRole('link', { name: 'Meridian Minerals', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Alpha Commodities' })).toHaveCount(0);
  const deniedResponse = page.waitForResponse(response => response.url() === alphaApiUrl);
  await page.goto(alphaPath);
  const response = await deniedResponse;
  expect(response.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Transaction unavailable' })).toBeVisible();
  await expect(page.getByText('Alpha Commodities')).toHaveCount(0);
});

test('staff can drill into commodities and both directories on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await signIn(page, organizations[0].email!);
  await expect(page.getByRole('heading', { name: 'Portfolio dashboard' })).toBeVisible();
  await page.getByRole('list', { name: 'Commodity ranking' }).getByRole('link', { name: /Sesame/ }).click();
  await expect(page.getByLabel('Filter by commodity')).toHaveValue('sesame');
  await expect(page.getByRole('link', { name: 'Alpha Commodities', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Horizon Trading', exact: true })).toHaveCount(0);
  await page.getByLabel('Filter by commodity').selectOption('');
  await page.getByLabel('Search transactions').fill('horizon');
  await expect(page.getByRole('link', { name: 'Horizon Trading', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Alpha Commodities', exact: true })).toHaveCount(0);

  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('link', { name: 'Investors' }).click();
  await page.getByRole('link', { name: /Investor A/ }).click();
  await expect(page.getByRole('heading', { name: 'Investor A' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Horizon Trading', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Meridian Minerals', exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await navigation.getByRole('link', { name: 'Investees' }).click();
  await page.getByRole('link', { name: /Meridian Minerals/ }).click();
  await expect(page.getByRole('heading', { name: 'Meridian Minerals' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Meridian Minerals', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('unauthenticated requests are rejected at the API', async ({ request }) => {
  const response = await request.get(alphaApiUrl);
  expect(response.status()).toBe(401);
});

test('staff can save transaction setup and only assigned parties can read it', async ({ page, request }) => {
  process.loadEnvFile('apps/api/.env');
  const url = process.env.SUPABASE_URL!;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  const clients = await Promise.all([0, 1, 2, 3].map(async index => {
    const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({
      email: organizations[index].email!,
      password: demoPassword,
    });
    if (error) throw error;
    return { client, headers: { Authorization: `Bearer ${data.session.access_token}` } };
  }));
  const api = 'http://127.0.0.1:3101/transactions';
  const name = `QA transaction setup ${randomUUID().slice(0, 8)}`;
  const id = randomUUID();
  const data = {
    id, name, commodity: 'Sesame',
    investeeId: organizations[3].id, investorId: organizations[1].id,
    capitalNaira: '120000.50', targetTonnes: '100', thresholdPct: '10',
    milestones: [{ title: 'Confirm procurement', dueDate: '2027-01-15' }],
  };

  const invalid = await request.post(api, { headers: clients[0].headers, data: { ...data, capitalNaira: '0' } });
  expect(invalid.status()).toBe(400);
  expect((await invalid.json()).message).toContain('capital');
  const wrongParty = await request.post(api, { headers: clients[0].headers, data: { ...data, investorId: organizations[3].id } });
  expect(wrongParty.status()).toBe(400);
  expect((await request.get(`${api}/${id}`, { headers: clients[0].headers })).status()).toBe(404);
  for (const { headers } of clients.slice(1)) {
    expect((await request.post(api, { headers, data })).status()).toBe(403);
  }
  const workspaces = await Promise.all(clients.map(({ headers }) => request.get('http://127.0.0.1:3101/workspace', { headers })));
  for (const response of workspaces) expect(response.status()).toBe(200);
  const [staffWorkspace, investorAWorkspace, investorBWorkspace, investeeWorkspace] =
    await Promise.all(workspaces.map(response => response.json()));
  expect(staffWorkspace.organizations.map((organization: { id: string }) => organization.id))
    .toEqual(expect.arrayContaining(organizations.slice(1).map(organization => organization.id)));
  expect(investorAWorkspace.organizations).toEqual([]);
  expect(investorBWorkspace.transactions.map((row: { id: string }) => row.id)).toContain(transactions[2].id);
  expect(investorBWorkspace.transactions.every((row: { financings: { investor_id: string }[] }) =>
    row.financings.length > 0 && row.financings.every(line => line.investor_id === organizations[2].id))).toBe(true);
  expect(investeeWorkspace.transactions.map((row: { investee_id: string }) => row.investee_id))
    .toEqual(expect.arrayContaining([organizations[3].id]));
  expect(investeeWorkspace.transactions.every((row: { investee_id: string }) => row.investee_id === organizations[3].id)).toBe(true);
  const directDenied = await clients[1].client.rpc('create_transaction_setup', {
    p_id: id, p_name: name, p_commodity: 'Sesame',
    p_investee_id: organizations[3].id, p_investor_id: organizations[1].id,
    p_capital_kobo: 12000050, p_target_tonnes: 100, p_threshold_pct: 10,
    p_milestones: [{ title: 'Confirm procurement', due_date: '2027-01-15' }],
  });
  expect(directDenied.error?.code).toBe('42501');

  await page.goto('/');
  await signIn(page, organizations[0].email!);
  await page.getByRole('link', { name: 'New transaction' }).click();
  await expect(page.getByRole('heading', { name: 'New transaction' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByLabel('Transaction name').fill(name);
  await page.getByLabel('Commodity').fill('Sesame');
  await page.getByLabel('Investee').selectOption(organizations[3].id);
  await page.getByLabel('Investor', { exact: true }).selectOption(organizations[1].id);
  await page.getByLabel('Capital deployed').fill('120000.50');
  await page.getByLabel('Procurement target').fill('100');
  await page.getByLabel('Shortfall alert threshold').fill('10');
  await page.getByLabel('Milestone 1 name').fill('Confirm procurement');
  await page.getByLabel('Due date').fill('2027-01-15');
  await page.getByRole('button', { name: 'Add milestone' }).click();
  await page.getByLabel('Milestone 2 name').fill('Confirm delivery');
  await page.getByLabel('Due date').nth(1).fill('2027-01-30');
  await page.getByRole('button', { name: 'Create transaction' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Confirm delivery')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  const savedId = new URL(page.url()).pathname.split('/').at(-1);
  for (const index of [1, 3]) {
    const result = await request.get(`${api}/${savedId}`, { headers: clients[index].headers });
    expect(result.status()).toBe(200);
    expect((await result.json()).transaction_milestones).toHaveLength(2);
  }
  const investorB = await request.get(`${api}/${savedId}`, { headers: clients[2].headers });
  expect(investorB.status()).toBe(404);
});
