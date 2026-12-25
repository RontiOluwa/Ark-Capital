import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { demoPassword, organizations } from '../scripts/demo-data.mjs';

test('staff manage profiles and plans, and only publication updates shared milestones', async ({ page, request }) => {
  test.setTimeout(60_000);
  process.loadEnvFile('apps/api/.env');
  const headersFor = async (index: number) => {
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({ email: organizations[index].email!, password: demoPassword });
    if (error) throw error;
    return { Authorization: `Bearer ${data.session.access_token}` };
  };
  const [staff, investor, unrelated, investee] = await Promise.all([0, 1, 2, 3].map(headersFor));
  const api = 'http://127.0.0.1:3101';
  const invalidProfile = { id: randomUUID(), name: '  ' };
  expect((await request.post(`${api}/workspace/investees`, { headers: staff, data: invalidProfile })).status()).toBe(400);
  expect((await request.post(`${api}/workspace/investees`, {
    headers: investor, data: { ...invalidProfile, name: 'Denied profile' },
  })).status()).toBe(403);
  expect((await request.patch(`${api}/workspace/investees/${organizations[1].id}`, {
    headers: staff, data: { name: 'Wrong organization kind' },
  })).status()).toBe(404);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/investees');
  await page.getByLabel('Email', { exact: true }).fill(organizations[0].email!);
  await page.getByLabel('Password', { exact: true }).fill(demoPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const name = `QA management profile ${randomUUID().slice(0, 8)}`;
  await page.getByRole('button', { name: 'Add investee' }).click();
  await page.getByLabel('Business name').fill(name);
  await page.getByLabel('Sector').fill('Agribusiness');
  await page.getByLabel('Business description').fill('Sources sesame from farming cooperatives.');
  await page.getByLabel('Contact email').fill(`management-${randomUUID()}@prudent.example`);
  await page.getByRole('button', { name: 'Create and send invitation' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await page.getByLabel('Business description').fill('Supplies cleaned sesame to exporters.');
  await page.getByRole('button', { name: 'Save investee profile' }).click();
  await expect(page.getByText('Supplies cleaned sesame to exporters.')).toBeVisible();

  const id = randomUUID();
  const path = `/transactions/${id}`;
  const detail = async (headers: typeof staff) => {
    const response = await request.get(api + path, { headers });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  };
  const created = await request.post(`${api}/transactions`, { headers: staff, data: {
    id, name: `QA management ${id.slice(0, 8)}`, commodity: 'Sesame', investorId: organizations[1].id,
    investeeId: organizations[3].id, capitalNaira: '1000', targetTonnes: '100', thresholdPct: '10',
    milestones: [{ title: 'Procurement', dueDate: '2027-02-15' }],
  } });
  expect(created.status()).toBe(201);

  await page.goto(path);
  await page.getByRole('button', { name: 'Edit transaction' }).click();
  const editedName = `QA management updated ${id.slice(0, 8)}`;
  await page.getByLabel('Transaction name').fill(editedName);
  await page.getByLabel('Commercial activity').fill('Procure, clean, and inspect sesame before dispatch.');
  await page.getByLabel('Planned start date').fill('2027-02-01');
  await page.getByLabel('Planned end date').fill('2027-01-31');
  await page.getByRole('button', { name: 'Save transaction plan' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The planned end date' }))
    .toHaveText('The planned end date must be on or after the start date.');
  await page.getByLabel('Planned end date').fill('2027-03-01');
  await page.getByRole('button', { name: 'Add milestone' }).click();
  await page.getByLabel('Milestone 2 name').fill('Dispatch inspection');
  await page.getByLabel('Milestone 2 due date').fill('2027-02-26');
  await page.getByRole('button', { name: 'Save transaction plan' }).click();
  await expect(page.getByRole('heading', { name: editedName })).toBeVisible();
  const original = await detail(staff);
  const milestone = original.transaction_milestones.find(row => row.title === 'Dispatch inspection');
  expect(milestone).toMatchObject({ due_date: '2027-02-26', progress: null });
  expect(original).toMatchObject({ planned_start_on: '2027-02-01', planned_end_on: '2027-03-01',
    financings: [{ capital_deployed_kobo: 100000 }], plan_version: 1 });
  const update = {
    version: 1, name: editedName, commodity: 'Sesame', commercialActivity: original.commercial_activity,
    plannedStartOn: '2027-02-01', plannedEndOn: '2027-03-01', targetTonnes: '100', thresholdPct: '10',
    milestones: original.transaction_milestones.map(row => ({
      id: row.id, title: row.id === milestone.id ? 'Dispatch confirmed' : row.title, dueDate: row.due_date,
    })),
  };
  expect((await request.patch(`${api}${path}/plan`, { headers: investor, data: update })).status()).toBe(403);
  expect((await request.patch(`${api}${path}/plan`, { headers: staff, data: { ...update, version: 0 } })).status()).toBe(409);
  expect((await request.get(api + path, { headers: unrelated })).status()).toBe(404);
  expect((await request.post(`${api}${path}/monitoring`, { headers: staff, data: {
    observations: 'Foreign milestone', actualTonnes: '100', milestoneProgress: [{ id: randomUUID(), status: 'completed' }],
  } })).status()).toBe(400);

  await page.getByRole('button', { name: 'New monitoring report' }).click();
  await page.getByLabel('Observations').fill('The sesame passed dispatch inspection.');
  await page.getByLabel('Actual procurement (tonnes)').fill('100');
  await page.getByLabel('Dispatch inspection progress').selectOption('completed');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Dispatch inspection progress')).toHaveValue('completed');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const sharedProgress = async (headers: typeof staff) => (await detail(headers)).transaction_milestones.find(row => row.id === milestone.id).progress;
  expect(await sharedProgress(investor)).toBeNull();
  expect(await sharedProgress(investee)).toBeNull();
  await page.getByRole('button', { name: 'Verify report' }).click();
  await expect(page.getByRole('button', { name: 'Publish report' })).toBeVisible();
  expect(await sharedProgress(investor)).toBeNull();
  expect(await sharedProgress(investee)).toBeNull();
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.getByText('Completed · Revision 1')).toBeVisible();
  for (const headers of [investor, investee]) {
    expect(await sharedProgress(headers)).toMatchObject({ status: 'completed', revision: 1 });
  }

  expect((await request.patch(`${api}${path}/plan`, { headers: staff, data: update })).status()).toBe(200);
  expect(await sharedProgress(investor)).toMatchObject({ status: 'completed', revision: 1 });
  const reports = await (await request.get(`${api}${path}/monitoring`, { headers: investee })).json();
  expect(reports[0].milestone_progress).toMatchObject([{ milestone_title: 'Dispatch inspection', due_on: '2027-02-26', status: 'completed' }]);
});
