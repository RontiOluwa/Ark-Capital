'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatKobo } from './finance-format';
import { transactionApi, type FinancingBalance } from './transaction-api';

type Repayment = {
  id: string; investor_id: string; amount_kobo: number; paid_on: string;
  reference: string | null; recorded_at: string;
};
const obligationStatuses = {
  paid: 'Paid', overdue: 'Overdue', due_today: 'Due today', partially_paid: 'Partially paid', scheduled: 'Scheduled',
};
type Obligation = {
  id: string; investor_id: string; investor_name: string; due_on: string; note: string | null;
  scheduled_kobo: string; paid_kobo: string; remaining_kobo: string; status: keyof typeof obligationStatuses;
};
type Finance = { balances: FinancingBalance[]; repayments: Repayment[]; obligations?: Obligation[] };
const date = Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeZone: 'Africa/Lagos' });
const timestamp = Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const today = () => Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Africa/Lagos' }).format(new Date());

function Obligations({ path, token, staff, balances, obligations, onSaved }: {
  path: string; token: string; staff: boolean; balances: FinancingBalance[];
  obligations: Obligation[]; onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const submission = useRef<string>(null);
  const byInvestor = balances.map(balance => {
    const items = obligations.filter(item => item.investor_id === balance.investor_id);
    const scheduled = items.reduce((sum, item) => sum + BigInt(item.scheduled_kobo), 0n);
    const remaining = items.reduce((sum, item) => sum + BigInt(item.remaining_kobo), 0n);
    return { balance, unscheduled: BigInt(balance.outstanding_kobo) - remaining, canSchedule: scheduled < BigInt(balance.deployed_kobo) };
  });
  const available = byInvestor.filter(row => row.canSchedule);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setFeedback('');
    submission.current ??= crypto.randomUUID();
    const fields = new FormData(event.currentTarget);
    try {
      const response = await transactionApi(`${path}/obligations`, token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: submission.current, investorId: fields.get('investorId'), amountNaira: fields.get('amountNaira'),
          dueOn: fields.get('dueOn'), note: fields.get('note'),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to save the obligation.');
      }
      submission.current = null;
      setOpen(false);
      setFeedback('Obligation scheduled.');
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the obligation.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="scheduled-obligations" aria-labelledby="obligations-heading">
      <div className="panel-heading">
        <div><h3 id="obligations-heading">Scheduled obligations</h3><p>Principal repayments count toward the earliest due installment first.</p></div>
        {staff && !open && available.length > 0 && (
          <button className="secondary" type="button" onClick={() => { setError(''); setFeedback(''); setOpen(true); }}>Schedule obligation</button>
        )}
      </div>
      {feedback && <p className="monitoring-feedback" role="status">{feedback}</p>}
      {staff && open && (
        <form className="report-editor" onSubmit={save}>
          <div className="form-grid">
            <label>Investor for obligation<select name="investorId" required defaultValue={available[0]?.balance.investor_id}>
              {available.map(({ balance }) => <option key={balance.investor_id} value={balance.investor_id}>{balance.investor_name}</option>)}
            </select></label>
            <label>Scheduled principal (₦)<input name="amountNaira" inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" required /></label>
            <label>Obligation due date<input name="dueOn" type="date" required /></label>
            <label>Obligation note (optional)<input name="note" maxLength={120} /></label>
          </div>
          {error && <p className="notice" role="alert">{error}</p>}
          <div className="report-actions">
            <button className="secondary" type="button" disabled={saving}
              onClick={() => { setOpen(false); submission.current = null; }}>Cancel</button>
            <button disabled={saving}>{saving ? 'Saving…' : 'Save obligation'}</button>
          </div>
        </form>
      )}
      {obligations.length ? <ul className="obligation-list">{obligations.map(item => (
        <li key={item.id}>
          <div className="obligation-item-header">
            <div><strong>{item.note ?? item.investor_name}</strong>
              <p>{item.note && <>{item.investor_name} · </>}Due <time dateTime={item.due_on}>{date.format(new Date(item.due_on))}</time></p>
            </div>
            <span className={`report-badge obligation-${item.status}`}>{obligationStatuses[item.status]}</span>
          </div>
          <dl className="report-metrics">
            <div><dt>Scheduled</dt><dd>{formatKobo(item.scheduled_kobo)}</dd></div>
            <div><dt>Paid toward installment</dt><dd>{formatKobo(item.paid_kobo)}</dd></div>
            <div><dt>Remaining</dt><dd>{formatKobo(item.remaining_kobo)}</dd></div>
          </dl>
        </li>
      ))}</ul> : <p className="hint">No agreed due dates have been recorded.</p>}
      {byInvestor.filter(row => row.unscheduled > 0n).map(({ balance, unscheduled }) => (
        <p className="obligation-unscheduled hint" key={balance.investor_id}>
          {balance.investor_name} · {formatKobo(unscheduled)} outstanding without a scheduled due date
        </p>
      ))}
    </section>
  );
}

export function FinancePanel({ transactionId, token, staff }: { transactionId: string; token: string; staff: boolean }) {
  const path = `/transactions/${transactionId}/finance`;
  const [finance, setFinance] = useState<Finance>();
  const [loadError, setLoadError] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const reference = useRef<string>(null);
  const openBalances = finance?.balances.filter(row => BigInt(row.outstanding_kobo) > 0n) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    void transactionApi(path, token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Finance load failed.');
        const result: Finance = await response.json();
        if (!controller.signal.aborted) { setFinance(result); setLoadError(false); }
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [path, token, attempt]);

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback('');
    setError('');
    reference.current ??= crypto.randomUUID();
    const fields = new FormData(event.currentTarget);
    try {
      const response = await transactionApi(`${path}/repayments`, token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: reference.current, investorId: fields.get('investorId'), amountNaira: fields.get('amountNaira'),
          paidOn: fields.get('paidOn'), reference: fields.get('reference'),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(typeof body?.message === 'string' ? body.message : 'Unable to record the repayment.');
      }
      setFormOpen(false);
      reference.current = null;
      setFeedback('Repayment recorded.');
      setAttempt(value => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to record the repayment.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel workspace-panel finance-panel" aria-labelledby="finance-heading">
      <div className="panel-heading">
        <div><h2 id="finance-heading">Funding and repayments</h2><p>Principal by assigned investor</p></div>
        {staff && openBalances.length > 0 && !formOpen && (
          <button type="button" onClick={() => { setFeedback(''); setError(''); setFormOpen(true); }}>Record repayment</button>
        )}
      </div>
      {feedback && <p className="monitoring-feedback" role="status">{feedback}</p>}
      {loadError ? <p className="notice" role="alert">Unable to load funding and repayments. <button className="secondary"
        onClick={() => setAttempt(value => value + 1)}>Try again</button></p> : !finance ? <p role="status">Loading funding…</p> : <>
        {finance.balances.map(balance => (
          <article className="funding-balance" key={balance.investor_id} aria-label={balance.investor_name}>
            <h3>{balance.investor_name}</h3>
            <dl className="report-metrics">
              <div><dt>Capital deployed</dt><dd>{formatKobo(balance.deployed_kobo)}</dd></div>
              <div><dt>Principal repaid</dt><dd>{formatKobo(balance.repaid_kobo)}</dd></div>
              <div><dt>Outstanding principal</dt><dd>{formatKobo(balance.outstanding_kobo)}</dd></div>
            </dl>
          </article>
        ))}
        {!finance.balances.length && <p className="empty-state">No investor funding is recorded for this transaction.</p>}
        {staff && formOpen && (
          <form className="report-editor" onSubmit={record}>
            <div className="form-grid">
              <label>Investor funding<select name="investorId" required defaultValue={openBalances[0]?.investor_id}>
                {openBalances.map(row => <option value={row.investor_id} key={row.investor_id}>{row.investor_name}</option>)}
              </select></label>
              <label>Principal received (₦)<input name="amountNaira" inputMode="decimal" pattern="[0-9]+(\.[0-9]{1,2})?" required /></label>
              <label>Payment date<input name="paidOn" type="date" required defaultValue={today()} max={today()} /></label>
              <label>Payment reference (optional)<input name="reference" maxLength={120} /></label>
            </div>
            {error && <p className="notice" role="alert">{error}</p>}
            <div className="report-actions">
              <button type="button" className="secondary" disabled={saving}
                onClick={() => { setFormOpen(false); reference.current = null; }}>Cancel</button>
              <button disabled={saving}>{saving ? 'Saving…' : 'Save repayment'}</button>
            </div>
          </form>
        )}
        {finance.obligations && <Obligations path={path} token={token} staff={staff} balances={finance.balances}
          obligations={finance.obligations} onSaved={() => setAttempt(value => value + 1)} />}
        <div className="repayment-history">
          <h3>Repayment history</h3>
          {finance.repayments.length ? <ul className="detail-list">{finance.repayments.map(payment => (
            <li key={payment.id}>
              <div><strong>{formatKobo(payment.amount_kobo)}</strong>
                <p>{finance.balances.find(row => row.investor_id === payment.investor_id)?.investor_name}
                  {payment.reference && <> · {payment.reference}</>}</p></div>
              <div><time dateTime={payment.paid_on}>{date.format(new Date(payment.paid_on))}</time>
                {staff && <p className="hint">Recorded {timestamp.format(new Date(payment.recorded_at))}</p>}</div>
            </li>
          ))}</ul> : <p className="hint">No principal repayments have been recorded.</p>}
        </div>
      </>}
    </section>
  );
}
