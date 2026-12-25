import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrincipalEntry } from './principal-entry.input.ts';

const repayment = {
  id: '10000000-0000-4000-8000-000000000001',
  investorId: '10000000-0000-4000-8000-000000000002',
  amountNaira: '100.05',
  paidOn: '2024-02-29',
  reference: ' Receipt 42 ',
};

test('valid repayment input preserves exact kobo, day and reference', () => {
  assert.deepEqual(parsePrincipalEntry(repayment, 'paidOn', 'reference'), {
    id: repayment.id, investorId: repayment.investorId, amountKobo: '10005',
    entryDate: '2024-02-29', note: 'Receipt 42',
  });
  assert.equal(parsePrincipalEntry({ ...repayment, amountNaira: '9999999999999.99' },
    'paidOn', 'reference').amountKobo, '999999999999999');
});

test('invalid amounts fail before reaching the database', () => {
  for (const amountNaira of ['0.00', '-5', '1.001', '1e3', '10000000000000', 25]) {
    assert.throws(() => parsePrincipalEntry({ ...repayment, amountNaira }, 'paidOn', 'reference'),
      { name: 'BadRequestException' });
  }
});

test('payment dates and obligation due dates are validated as calendar days', () => {
  assert.throws(() => parsePrincipalEntry({ ...repayment, paidOn: '2025-02-29' }, 'paidOn', 'reference'),
    { message: 'Enter a valid payment date.' });
  assert.throws(() => parsePrincipalEntry({ ...repayment, dueOn: '2027-04-31' }, 'dueOn', 'note'),
    { message: 'Enter a valid due date.' });
  assert.equal(parsePrincipalEntry({ ...repayment, dueOn: '2027-04-30', note: '  ' }, 'dueOn', 'note').note, null);
  assert.throws(() => parsePrincipalEntry({ ...repayment, investorId: 'invalid' }, 'paidOn', 'reference'),
    { message: 'Select an investor funding record.' });
});
