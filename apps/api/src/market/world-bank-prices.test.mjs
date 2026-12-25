import assert from 'node:assert/strict';
import test from 'node:test';
import { commodityKey, parseMonthlyPrices } from './world-bank-prices.ts';

test('workbook import discovers priced series, preserves units and represents gaps', () => {
  const prices = parseMonthlyPrices([
    ['World Bank Commodity Price Data'],
    ['Updated on December 02, 2024'],
    [null, 'Gold', 'Silver **', 'Index', 'Plywood'],
    [null, '($/troy oz)', '($/troy oz)', '(2010=100)', '(cents/sheet)'],
    ['2024M09', 2100, 29, 125, 340],
    ['2024M10', 2200, '…', 120, 335],
    ['2024M11', 2300, 30.25, 130, 345],
    ['2024M12', 9999, 9999, 9999, 9999],
  ], 'https://example.test/workbook.xlsx');
  assert.deepEqual(prices.map(price => [price.commodity, price.price, price.unit, price.currency_unit]), [
    ['gold', 2300, 'troy ounce', 'USD'],
    ['silver', 30.25, 'troy ounce', 'USD'],
    ['plywood', 345, 'sheet', 'US cents'],
  ]);
  assert.equal(prices[1].history.length, 12);
  assert.deepEqual(prices[1].history.slice(-3).map(row => row.price), [29, null, 30.25]);
  assert.equal(commodityKey('  Coal, South African  '), 'coal south african');
});
