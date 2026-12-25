import assert from 'node:assert/strict';
import test from 'node:test';
import { formatKobo, repaymentPercent, sumBalances } from './finance-format.ts';

test('repayment progress uses each investment’s own deployed capital', () => {
  assert.equal(repaymentPercent(3_000_000_000n, 10_000_000_000n), 30);
  assert.equal(repaymentPercent(0n, 5_000_000_000n), 0);
  assert.equal(repaymentPercent(5_000_000n, 10_000_000n), 50);
  assert.equal(repaymentPercent(100n, 100n), 100);
  assert.equal(repaymentPercent(0n, 0n), 0);
});

test('repayment progress rounds to two decimal places', () => {
  assert.equal(repaymentPercent(1n, 32n), 3.13);
  assert.equal(repaymentPercent(1n, 3n), 33.33);
  assert.equal(repaymentPercent(2n, 3n), 66.67);
});

test('portfolio totals and formatted amounts preserve individual kobo', () => {
  const rows = [
    { deployed_kobo: '9007199254740993', repaid_kobo: '1', outstanding_kobo: '9007199254740992' },
    { deployed_kobo: '199', repaid_kobo: '100', outstanding_kobo: '99' },
  ];
  assert.deepEqual(sumBalances(rows), {
    deployed: 9007199254741192n, repaid: 101n, outstanding: 9007199254741091n,
  });
  assert.equal(formatKobo(9007199254741192n), '₦90,071,992,547,411.92');
  assert.equal(formatKobo(101n), '₦1.01');
});
