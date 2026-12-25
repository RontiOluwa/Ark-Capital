import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { demoPassword, organizations } from '../scripts/demo-data.mjs';
import { transactionMail } from './helpers/transaction-mail';

const inspection = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a40YAAAAASUVORK5CYII=', 'base64');
const api = 'http://127.0.0.1:3101';


test('staff publish a protected shortfall alert and share a mitigation recommendation', async ({ page, request, browser }) => {
  test.setTimeout(60_000);
  process.loadEnvFile('apps/api/.env');
  const clients = await Promise.all([0, 1, 2, 3].map(async index => {
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({ email: organizations[index].email!, password: demoPassword });
    if (error) throw error;
    return { client, headers: { Authorization: `Bearer ${data.session.access_token}` } };
  }));
  const [staff, investor, unrelated, investee] = clients;
  const transactionId = randomUUID();
  const name = `QA monitoring ${transactionId.slice(0, 8)}`;
  const transactionPath = `/transactions/${transactionId}`;
  const path = `${api}${transactionPath}/monitoring`;
  const expectedRecipients = [organizations[1].email, organizations[3].email].sort();

  const reportEmails = () => transactionMail(request, transactionPath, 'Prudent Monitoring report published');
  async function notificationRecipients() {
    return (await reportEmails()).flatMap(message => message.recipients).sort();
  }

  const created = await request.post(`${api}/transactions`, { headers: staff.headers, data: {
    id: transactionId, name, commodity: 'Sesame', investeeId: organizations[3].id, investorId: organizations[1].id,
    capitalNaira: '100000000', targetTonnes: '100', thresholdPct: '10',
    milestones: [{ title: 'Complete procurement', dueDate: '2027-01-31' }],
  } });
  expect(created.status()).toBe(201);

  await page.goto(transactionPath);
  await page.getByLabel('Email').fill(organizations[0].email!);
  await page.getByLabel('Password', { exact: true }).fill(demoPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'New monitoring report' }).click();
  await page.getByLabel('Observations').fill('Inspection verified 80 tonnes received.');
  await page.getByLabel('Actual procurement').fill('80');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();

  const draftList = await request.get(path, { headers: staff.headers });
  expect(draftList.status()).toBe(200);
  const [draft] = await draftList.json();
  expect(draft.status).toBe('draft');
  expect(draft.alerts).toBeNull();
  const evidencePath = `${path}/${draft.id}/evidence`;
  const actions = `${path}/${draft.id}/actions`;
  const recommendations = `${path}/${draft.id}/recommendations`;
  const recommendation = 'Confirm sourcing for the remaining 20 tonnes and agree a delivery date.';
  const mitigationAction = 'Prudent contacted the procurement lead.';
  expect((await request.post(`${actions}/publish`, { headers: staff.headers })).status()).toBe(409);
  expect((await request.post(`${actions}/verify`, { headers: investor.headers })).status()).toBe(403);
  expect((await request.post(recommendations, { headers: staff.headers, data: { id: randomUUID(), recommendation } })).status()).toBe(409);

  await page.getByLabel('Evidence file').setInputFiles({ name: 'inspection.png', mimeType: 'image/png', buffer: inspection });
  await page.getByRole('button', { name: 'Attach evidence' }).click();
  await expect(page.getByRole('button', { name: 'inspection.png' })).toBeVisible();
  const evidence = await request.get(evidencePath, { headers: staff.headers });
  expect(evidence.status()).toBe(200);
  const [{ key }] = await evidence.json();
  const downloadPath = `${evidencePath}/${key}`;
  expect((await request.get(downloadPath, { headers: investor.headers })).status()).toBe(404);
  expect(await (await request.get(path, { headers: investor.headers })).json()).toEqual([]);

  async function reportsOnDashboard(headers: typeof staff.headers) {
    const response = await request.get(`${api}/workspace`, { headers });
    expect(response.status()).toBe(200);
    const workspace = await response.json();
    return workspace.transactions.find((transaction: { id: string }) => transaction.id === transactionId).monitoring_reports;
  }
  expect(await reportsOnDashboard(investor.headers)).toEqual([]);
  expect(await reportsOnDashboard(staff.headers)).toEqual([]);
  expect(await notificationRecipients()).toEqual([]);
  expect((await investor.client.rpc('claim_report_email')).error).not.toBeNull();
  await page.getByRole('button', { name: 'Verify report' }).click();
  await expect(page.getByText('Verified', { exact: true })).toBeVisible();
  expect(await (await request.get(path, { headers: investee.headers })).json()).toEqual([]);
  expect(await reportsOnDashboard(investor.headers)).toEqual([]);
  expect(await notificationRecipients()).toEqual([]);
  expect((await request.post(evidencePath, {
    headers: staff.headers,
    multipart: { file: { name: 'extra.png', mimeType: 'image/png', buffer: inspection } },
  })).status()).toBe(409);

  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.getByText('20% procurement shortfall')).toBeVisible();
  const repeats = await Promise.all([1, 2].map(() => request.post(`${actions}/publish`, { headers: staff.headers })));
  for (const repeat of repeats) expect(repeat.status()).toBe(201);
  await expect.poll(notificationRecipients, { timeout: 15_000 }).toEqual(expectedRecipients);
  for (const email of await reportEmails()) {
    expect(email.text).toContain(`Transaction: ${name}`);
    expect(email.text).toContain('Procurement target: 100 tonnes');
    expect(email.text).toContain('Verified procurement: 80 tonnes');
    expect(email.text).toContain('Alert threshold: 10%');
    expect(email.text).toContain('Risk alert: 20% procurement shortfall');
    expect(email.text).toContain('Published findings:');
  }
  const [published] = await (await request.get(path, { headers: staff.headers })).json();
  expect(published.audit.map((event: { action: string }) => event.action)).toEqual(['created', 'verified', 'published']);
  expect(published.alerts).toEqual({ shortfall_pct: 20, mitigations: [] });
  for (const party of [investor, investee]) {
    const [report] = await (await request.get(path, { headers: party.headers })).json();
    expect(report).toMatchObject({ status: 'published', actual_tonnes: 80, alerts: { shortfall_pct: 20 }, audit: [] });
    const download = await request.get(downloadPath, { headers: party.headers });
    expect(download.status()).toBe(200);
    expect(await download.body()).toEqual(inspection);
  }
  expect((await request.get(path, { headers: unrelated.headers })).status()).toBe(404);
  expect((await request.get(downloadPath, { headers: unrelated.headers })).status()).toBe(404);
  const direct = await unrelated.client.storage.from('evidence').download(`${draft.id}/${key}`);
  expect(direct.error).not.toBeNull();

  const invalidAdvice = await request.post(recommendations, { headers: staff.headers, data: {
    id: randomUUID(), recommendation: '  ',
  } });
  expect(invalidAdvice.status()).toBe(400);
  for (const party of [investor, investee]) {
    const rejected = await request.post(recommendations, { headers: party.headers, data: { id: randomUUID(), recommendation } });
    expect(rejected.status()).toBe(403);
  }
  await page.getByRole('button', { name: 'Add recommendation' }).click();
  await page.getByLabel('Recommendation', { exact: true }).fill(recommendation);
  await page.getByLabel('Mitigation action (optional)', { exact: true }).fill(mitigationAction);
  await page.getByRole('button', { name: 'Post recommendation' }).click();
  await expect(page.getByText(recommendation, { exact: true })).toBeVisible();
  await expect(page.getByText(mitigationAction)).toBeVisible();
  const [withAdvice] = await (await request.get(path, { headers: staff.headers })).json();
  const [entry] = withAdvice.alerts.mitigations;
  const retry = await request.post(recommendations, { headers: staff.headers, data: {
    id: entry.id, recommendation, mitigationAction,
  } });
  expect(retry.status()).toBe(201);
  for (const party of [investor, investee]) {
    const [report] = await (await request.get(path, { headers: party.headers })).json();
    expect(report.alerts.mitigations).toMatchObject([{ recommendation, mitigation_action: mitigationAction }]);
  }
  const blockedAdvice = await unrelated.client.from('monitoring_mitigations').select('id').eq('id', entry.id);
  expect(blockedAdvice.error).toBeNull();
  expect(blockedAdvice.data).toEqual([]);
  expect((await request.post(recommendations, { headers: unrelated.headers, data: { id: randomUUID(), recommendation } })).status()).toBe(404);

  await Promise.all([1, 3].map(async index => {
    const reader = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await reader.goto(transactionPath);
      await reader.getByLabel('Email').fill(organizations[index].email!);
      await reader.getByLabel('Password', { exact: true }).fill(demoPassword);
      await reader.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(reader.getByText(recommendation, { exact: true })).toBeVisible();
      await expect(reader.getByRole('button', { name: 'Add recommendation' })).toHaveCount(0);
    } finally {
      await reader.close();
    }
  }));

  await page.getByRole('button', { name: 'Start amendment' }).click();
  await expect(page.getByText('Previously verified and published: 80 tonnes.')).toBeVisible();
  await page.getByLabel('Observations').fill('Received the remaining 20 tonnes.');
  await page.getByLabel('Additional procurement (tonnes)').fill('20');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Revision 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add recommendation' })).toBeVisible();
  const dashboard = await reportsOnDashboard(investor.headers);
  expect(dashboard).toEqual([{ revision: 1, actual_tonnes: 80, monitoring_alerts: { shortfall_pct: 20 } }]);
  const [amendment] = await (await request.get(path, { headers: staff.headers })).json();
  expect(amendment).toMatchObject({ actual_tonnes: 100, additional_tonnes: 20, audit: [{ action: 'amended' }] });
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Additional procurement (tonnes)')).toHaveValue('20');
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect((await (await request.get(path, { headers: staff.headers })).json())[0])
    .toMatchObject({ actual_tonnes: 100, additional_tonnes: 20 });
  expect(await notificationRecipients()).toEqual(expectedRecipients);
  await page.getByRole('button', { name: 'Verify report' }).click();
  await expect(page.getByRole('button', { name: 'Publish report' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add recommendation' })).toBeVisible();
  expect(await notificationRecipients()).toEqual(expectedRecipients);
  await page.getByRole('button', { name: 'Publish report' }).click();
  await expect(page.getByText('Procurement target met', { exact: true })).toBeVisible();
  await expect(page.getByText('Recommendations are closed on this earlier revision.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add recommendation' })).toHaveCount(0);
  await expect(page.getByText(recommendation, { exact: true })).toBeVisible();

  const historicalWrite = await request.post(recommendations, {
    headers: staff.headers, data: { id: randomUUID(), recommendation: 'This alert has already been superseded.' },
  });
  expect(historicalWrite.status()).toBe(409);
  const directHistoricalWrite = await staff.client.from('monitoring_mitigations').insert({
    id: randomUUID(), report_id: draft.id, recommendation: 'Attempt to bypass the API.',
  });
  expect(directHistoricalWrite.error?.code).toBe('55000');
  const publishedForInvestor = await (await request.get(path, { headers: investor.headers })).json();
  expect(publishedForInvestor[0]).toMatchObject({ revision: 2, actual_tonnes: 100, alerts: null });
  expect(publishedForInvestor[1].alerts.mitigations).toMatchObject([{ recommendation, mitigation_action: mitigationAction }]);
  await expect.poll(notificationRecipients, { timeout: 15_000 }).toEqual([...expectedRecipients, ...expectedRecipients].sort());
  const amendedEmails = (await reportEmails()).filter(email => email.text.includes('Report revision: 2'));
  expect(amendedEmails).toHaveLength(2);
  for (const email of amendedEmails) {
    expect(email.text).toContain('Verified procurement: 100 tonnes');
    expect(email.text).toContain('Additional procurement this revision: 20 tonnes');
    expect(email.text).toContain('No procurement shortfall alert was raised');
  }
});
