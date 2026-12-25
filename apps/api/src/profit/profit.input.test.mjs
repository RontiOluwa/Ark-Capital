import assert from 'node:assert/strict';
import test from 'node:test';
import { parseProfitAssumptions } from './profit.input.ts';

test('profit assumptions preserve fractional tonnes and exact kobo', () => {
  assert.deepEqual(parseProfitAssumptions({ quantity: '10.125', price: '1000.05', cost: '10000' }),
    { p_quantity: '10.125', p_price: '100005', p_cost: '1000000' });
  assert.equal(parseProfitAssumptions({ quantity: '1', price: '0', cost: '0' }).p_price, '0');
});

test('invalid quantities and costs are rejected before reaching the database', () => {
  for (const body of [{quantity:'0',price:'1',cost:'0'}, {quantity:'1.0001',price:'1',cost:'0'},
    {quantity:'1',price:'1e8',cost:'0'}, {quantity:'1',price:'1',cost:'-1'}]) {
    assert.throws(() => parseProfitAssumptions(body), { name: 'BadRequestException' });
  }
});
