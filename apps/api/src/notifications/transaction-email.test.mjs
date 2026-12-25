import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTransactionEmail } from './transaction-email.ts';

const base = {
  id: 'job', claim_token: 'claim', transaction_id: 'tx', recipient_email: 'test@prudent.example',
  payload: { transaction_name: 'Sesame procurement', commodity: 'Sesame', investee: 'Alpha' },
};

test('published reports explain the alert and use a sign-in link to the monitoring section', () => {
  const message = formatTransactionEmail({
    ...base, event_kind: 'report_published',
    payload: {
      ...base.payload, revision: 1, actual_tonnes: '80', target_tonnes: '100',
      threshold_pct: '10', alert_pct: '20', shortfall_pct: '20', observations: 'Verified findings.',
    },
  }, 'https://portal.example');
  assert.match(message.text, /Verified procurement: 80 tonnes/);
  assert.match(message.text, /Risk alert: 20% procurement shortfall/);
  assert.match(message.text, /Published findings:\nVerified findings\./);
  assert.match(message.text, /https:\/\/portal\.example\/transactions\/tx#monitoring-heading/);
});

test('repayment emails preserve exact kobo from the recorded event', () => {
  const message = formatTransactionEmail({
    ...base, event_kind: 'payment_recorded',
    payload: {
      ...base.payload, amount_kobo: '2525', repaid_kobo: '2525', outstanding_kobo: '7500',
      paid_on: '2027-01-20', reference: 'Receipt 42',
    },
  }, 'https://portal.example');
  assert.match(message.text, /Principal received: ₦25\.25/);
  assert.match(message.text, /Outstanding principal: ₦75\.00/);
  assert.match(message.text, /Payment date: 20 Jan 2027/);
  assert.match(message.text, /Receipt 42/);
});
