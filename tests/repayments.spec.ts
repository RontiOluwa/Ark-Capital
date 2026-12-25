import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { demoPassword, financings, organizations, principalRepayments, transactions } from '../scripts/demo-data.mjs';
import { transactionMail } from './helpers/transaction-mail';

test('schedule obligations, apply repayments in due-date order, and protect balances', async ({ page, request }) => {
  test.setTimeout(60_000);
  process.loadEnvFile('apps/api/.env');
  const clientFor = async (index: number) => {
    const client = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await client.auth.signInWithPassword({ email: organizations[index].email!, password: demoPassword });
    if (error) throw error;
    return { client, headers: { Authorization: `Bearer ${data.session.access_token}` } };
  };
  const [staff, investor, unrelated, investee] = await Promise.all([0, 1, 2, 3].map(clientFor));
  const api = 'http://127.0.0.1:3101';
  const workspace = async (headers: typeof staff.headers) => {
    const result = await request.get(`${api}/workspace`, { headers });
    expect(result.status()).toBe(200);
    return (await result.json()).balances as { transaction_id: string; outstanding_kobo: string }[];
  };
  const original = new Set(transactions.map(transaction => transaction.id));
  function total(balances: Awaited<ReturnType<typeof workspace>>) {
    return balances.reduce((sum, row) => sum + BigInt(row.outstanding_kobo), 0n);
  }
  for (const [party, organizationIndex, opening] of [[investor, 1, 13_000_000_000n], [unrelated, 2, 5_000_000_000n]] as const) {
    const investorId = organizations[organizationIndex].id;
    const deployed = financings.filter(row => row.investor_id === investorId)
      .reduce((sum, row) => sum + BigInt(row.capital_deployed_kobo), 0n);
    const seeded = principalRepayments.filter(row => row.investor_id === investorId);
    expect(deployed - seeded.reduce((sum, row) => sum + BigInt(row.amount_kobo), 0n)).toBe(opening);

    const { data: posted, error } = await party.client.from('principal_repayments')
      .select('id, amount_kobo').in('transaction_id', [...original]).eq('investor_id', investorId);
    expect(error).toBeNull();
    for (const row of seeded) expect(posted).toContainEqual({ id: row.id, amount_kobo: row.amount_kobo });
    expect(total((await workspace(party.headers)).filter(row => original.has(row.transaction_id))))
      .toBe(deployed - (posted ?? []).reduce((sum, row) => sum + BigInt(row.amount_kobo), 0n));
  }
  const unrelatedBefore = total(await workspace(unrelated.headers));
  const investorBefore = total(await workspace(investor.headers));

  const id = randomUUID();
  const name = `QA repayment ${id.slice(0, 8)}`;
  expect((await request.post(`${api}/transactions`, { headers: staff.headers, data: {
    id, name, commodity: 'Sesame', investorId: organizations[1].id, investeeId: organizations[3].id,
    capitalNaira: '100.25', targetTonnes: '100', thresholdPct: '10',
    commercialActivity: 'Procure and dispatch sesame', plannedStartOn: '2027-01-01', plannedEndOn: '2027-01-31',
    milestones: [{ title: 'Procurement', dueDate: '2027-01-31' }],
  } })).status()).toBe(201);
  const path = `${api}/transactions/${id}/finance`;
  const expectedRecipients = [organizations[1].email, organizations[3].email].sort();

  async function verifyEmails(subject: string, detailGroups: string[][]) {
    const find = () => transactionMail(request, `/transactions/${id}`, subject);
    await expect.poll(async () => (await find()).length, { timeout: 15_000 }).toBe(2 * detailGroups.length);
    const messages = await find();
    for (const details of detailGroups) {
      const matching = messages.filter(message => details.every(detail => message.text.includes(detail)));
      expect(matching.flatMap(message => message.recipients).sort()).toEqual(expectedRecipients);
      for (const message of matching) {
        expect(message.text).toContain(`Transaction: ${name}`);
        expect(message.text).toContain('Investor: Investor A');
        expect(message.text).toContain('Investee: Alpha Commodities');
      }
    }
  }
  const payment = { id: randomUUID(), investorId: organizations[1].id, amountNaira: '25.25', paidOn: '2026-11-22', reference: 'QA principal payment' };
  const formatDate = Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Africa/Lagos' });
  const firstDue = formatDate.format(new Date(Date.now() - 86_400_000));
  const secondDue = formatDate.format(new Date(Date.now() + 86_400_000));
  const firstObligation = {
    id: randomUUID(), investorId: organizations[1].id, amountNaira: '40', dueOn: firstDue, note: 'First installment',
  };
  expect((await request.get(path, { headers: unrelated.headers })).status()).toBe(404);
  expect((await request.post(`${path}/repayments`, { headers: investor.headers, data: payment })).status()).toBe(403);
  expect((await request.post(`${path}/repayments`, { headers: staff.headers, data: { ...payment, amountNaira: '0' } })).status()).toBe(400);
  expect((await request.post(`${path}/obligations`, { headers: investor.headers, data: firstObligation })).status()).toBe(403);

  await page.goto(`/transactions/${id}`);
  await page.getByLabel('Email', { exact: true }).fill(organizations[0].email!);
  await page.getByLabel('Password', { exact: true }).fill(demoPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Schedule obligation' }).click();
  await page.getByLabel('Scheduled principal').fill(firstObligation.amountNaira);
  await page.getByLabel('Obligation due date').fill(firstDue);
  await page.getByLabel('Obligation note').fill(firstObligation.note);
  await page.getByRole('button', { name: 'Save obligation' }).click();
  await expect(page.getByText('Obligation scheduled.')).toBeVisible();
  await expect(page.getByText('Overdue', { exact: true })).toBeVisible();
  const secondObligation = { ...firstObligation, id: randomUUID(), amountNaira: '60.25', dueOn: secondDue, note: 'Second installment' };
  expect((await request.post(`${path}/obligations`, { headers: staff.headers, data: secondObligation })).status()).toBe(201);
  expect((await request.post(`${path}/obligations`, { headers: staff.headers, data: secondObligation })).status()).toBe(201);
  expect((await request.post(`${path}/obligations`, { headers: staff.headers, data: {
    ...secondObligation, id: randomUUID(), amountNaira: '0.01',
  } })).status()).toBe(409);
  await page.getByRole('button', { name: 'Record repayment' }).click();
  await page.getByLabel('Principal received').fill(payment.amountNaira);
  await page.getByLabel('Payment date').fill(payment.paidOn);
  await page.getByLabel('Payment reference').fill(payment.reference);
  await page.getByRole('button', { name: 'Save repayment' }).click();
  await expect(page.getByText('Repayment recorded.')).toBeVisible();
  await expect(page.getByText('₦75.00', { exact: true })).toBeVisible();

  for (const party of [investor, investee]) {
    const response = await request.get(path, { headers: party.headers });
    expect(response.status()).toBe(200);
    const { balances, repayments, obligations } = await response.json();
    expect(balances).toMatchObject([{ investor_name: 'Investor A', deployed_kobo: '10025', repaid_kobo: '2525', outstanding_kobo: '7500' }]);
    expect(repayments).toMatchObject([{ amount_kobo: 2525, reference: payment.reference }]);
    expect(obligations).toMatchObject([
      { note: 'First installment', status: 'overdue', scheduled_kobo: '4000', paid_kobo: '2525', remaining_kobo: '1475' },
      { note: 'Second installment', status: 'scheduled', scheduled_kobo: '6025', paid_kobo: '0', remaining_kobo: '6025' },
    ]);
    expect((await request.post(`${path}/repayments`, { headers: party.headers, data: payment })).status()).toBe(403);
    expect((await request.post(`${path}/obligations`, { headers: party.headers, data: firstObligation })).status()).toBe(403);
  }
  const unrelatedObligations = await unrelated.client.from('principal_obligation_status').select('id').eq('transaction_id', id);
  expect(unrelatedObligations.error).toBeNull();
  expect(unrelatedObligations.data).toEqual([]);
  expect(total(await workspace(investor.headers))).toBe(investorBefore + 7500n);
  expect(total(await workspace(unrelated.headers))).toBe(unrelatedBefore);
  const last = { ...payment, id: randomUUID(), amountNaira: '75', reference: 'Final principal repayment' };
  const results = await Promise.all([last, { ...last, id: randomUUID() }].map(data =>
    request.post(`${path}/repayments`, { headers: staff.headers, data })));
  expect(results.map(response => response.status()).sort()).toEqual([201, 409]);
  const accepted = await results.find(result => result.status() === 201)!.json();
  expect((await request.post(`${path}/repayments`, {
    headers: staff.headers, data: { ...last, id: accepted.id },
  })).status()).toBe(201);
  const fullyRepaid = await (await request.get(path, { headers: investor.headers })).json();
  expect(fullyRepaid.balances[0].outstanding_kobo).toBe('0');
  expect(fullyRepaid.repayments).toHaveLength(2);
  expect(fullyRepaid.obligations).toMatchObject([
    { status: 'paid', paid_kobo: '4000', remaining_kobo: '0' },
    { status: 'paid', paid_kobo: '6025', remaining_kobo: '0' },
  ]);

  await verifyEmails('Prudent Monitoring transaction created', [[
    'Capital deployed: ₦100.25', 'Procurement target: 100 tonnes', 'Commercial activity: Procure and dispatch sesame',
    'Planned start: 1 Jan 2027', '- Procurement: 31 Jan 2027',
  ]]);
  await verifyEmails('Prudent Monitoring payment scheduled', [
    ['Scheduled principal: ₦40.00', 'Due date:', 'Schedule note: First installment', 'Remaining on this installment: ₦40.00'],
    ['Scheduled principal: ₦60.25', 'Schedule note: Second installment'],
  ]);
  await verifyEmails('Prudent Monitoring repayment recorded', [
    ['Principal received: ₦25.25', 'Payment date: 22 Nov 2026', 'Payment reference: QA principal payment', 'Outstanding principal: ₦75.00'],
    ['Principal received: ₦75.00', 'Payment reference: Final principal repayment', 'Outstanding principal: ₦0.00'],
  ]);
});
