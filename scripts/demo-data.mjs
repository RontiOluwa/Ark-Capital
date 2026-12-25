export const demoPassword = 'Prudent-local-demo-2026!';

export const organizations = [
  { id: '10000000-0000-4000-8000-000000000001', name: 'Prudent', kind: 'staff', email: 'staff@prudent.example' },
  { id: '10000000-0000-4000-8000-000000000002', name: 'Investor A', kind: 'investor', email: 'investor-a@prudent.example' },
  { id: '10000000-0000-4000-8000-000000000003', name: 'Investor B', kind: 'investor', email: 'investor-b@prudent.example' },
  { id: '10000000-0000-4000-8000-000000000004', name: 'Alpha Commodities', kind: 'investee', email: 'alpha@prudent.example' },
  { id: '10000000-0000-4000-8000-000000000005', name: 'Horizon Trading', kind: 'investee' },
  { id: '10000000-0000-4000-8000-000000000006', name: 'Meridian Minerals', kind: 'investee' },
];

export const transactions = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'Alpha Commodities', commodity: 'Sesame', investee_id: organizations[3].id, procurement_target_tonnes: 100, deviation_threshold_pct: 10 },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Horizon Trading', commodity: 'Soybeans', investee_id: organizations[4].id },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Meridian Minerals', commodity: 'Lithium', investee_id: organizations[5].id },
];

export const financings = [
  { transaction_id: transactions[0].id, investor_id: organizations[1].id, capital_deployed_kobo: 10_000_000_000 },
  { transaction_id: transactions[1].id, investor_id: organizations[1].id, capital_deployed_kobo: 5_000_000_000 },
  { transaction_id: transactions[2].id, investor_id: organizations[2].id, capital_deployed_kobo: 6_000_000_000 },
];

export const principalRepayments = [
  { id: '21000000-0000-4000-8000-000000000001', transaction_id: transactions[0].id,
    investor_id: organizations[1].id, amount_kobo: 2_000_000_000, paid_on: '2026-11-22', reference: 'Assessment opening repayment' },
  { id: '21000000-0000-4000-8000-000000000002', transaction_id: transactions[2].id,
    investor_id: organizations[2].id, amount_kobo: 1_000_000_000, paid_on: '2026-11-22', reference: 'Assessment opening repayment' },
];
