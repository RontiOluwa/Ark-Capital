import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTransactionPlan, parseTransactionSetup } from './transaction-setup.input.ts';

const business = {
  name: ' Sesame procurement ',
  commodity: 'Sesame',
  targetTonnes: '100.125',
  thresholdPct: '10.5',
  milestones: [{ title: 'Receiving inspection', dueDate: '2027-03-15' }],
};

test('transaction setup converts capital to kobo and prepares planned milestones', () => {
  const setup = parseTransactionSetup({
    ...business,
    id: '10000000-0000-4000-8000-000000000001',
    investorId: '10000000-0000-4000-8000-000000000002',
    investeeId: '10000000-0000-4000-8000-000000000003',
    capitalNaira: '9000000.01',
  });
  assert.equal(setup.p_name, 'Sesame procurement');
  assert.equal(setup.p_capital_kobo, '900000001');
  assert.deepEqual(setup.p_milestones, [{ title: 'Receiving inspection', due_date: '2027-03-15' }]);
});

test('transaction plan validates date order and procurement settings', () => {
  const plan = { ...business, version: 0, plannedStartOn: '2027-03-15', plannedEndOn: '2027-03-15' };
  assert.equal(parseTransactionPlan(plan).p_plan.planned_end_on, '2027-03-15');
  assert.throws(() => parseTransactionPlan({ ...plan, plannedEndOn: '2027-03-14' }),
    { message: 'The planned end date must be on or after the start date.' });
  assert.throws(() => parseTransactionPlan({ ...plan, targetTonnes: '' }), { name: 'BadRequestException' });
  assert.throws(() => parseTransactionPlan({ ...plan, thresholdPct: '100.01' }), { name: 'BadRequestException' });
});
