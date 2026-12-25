import type { FinancingBalance } from './transaction-api';

const wholeNaira = Intl.NumberFormat('en-NG');

export function formatKobo(amount: string | number | bigint) {
  const value = BigInt(amount);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '−' : ''}₦${wholeNaira.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function sumBalances(balances: FinancingBalance[]) {
  return balances.reduce((total, item) => ({
    deployed: total.deployed + BigInt(item.deployed_kobo),
    repaid: total.repaid + BigInt(item.repaid_kobo),
    outstanding: total.outstanding + BigInt(item.outstanding_kobo),
  }), { deployed: 0n, repaid: 0n, outstanding: 0n });
}

export function repaymentPercent(repaid: bigint, deployed: bigint) {
  if (deployed <= 0n) return 0;
  // Round at basis-point precision before converting the small percentage to a number.
  return Number((repaid * 10000n + deployed / 2n) / deployed) / 100;
}
