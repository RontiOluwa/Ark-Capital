'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { formatKobo } from './finance-format';
import { transactionApi } from './transaction-api';

type Estimate = {
  expected_quantity_tonnes: string;
  expected_price_kobo: string;
  attributable_cost_kobo: string;
  projected_revenue_kobo: string;
  projected_profit_kobo: string;
  margin_pct: string | null;
};

function nairaInput(kobo?: string) {
  return kobo === undefined ? '' : formatKobo(kobo).replace(/[^\d.]/g, '');
}

export function ProfitPanel({ transactionId, token, staff }: { transactionId: string; token: string; staff: boolean }) {
  const path = `/transactions/${transactionId}/profit-estimate`;
  const [estimate, setEstimate] = useState<Estimate | null>();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void transactionApi(path, token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Unable to load the estimate.');
        const data = await response.json();
        if (!controller.signal.aborted) setEstimate(data.estimate);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load the estimate. Refresh and try again.'); });
    return () => controller.abort();
  }, [path, token, attempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      const response = await transactionApi(path, token, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: fields.get('quantity'), price: fields.get('price'), cost: fields.get('cost') }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(typeof failure?.message === 'string' ? failure.message : 'Unable to save the estimate.');
      }
      setEditing(false);
      setNotice('Profit estimate saved.');
      setAttempt(value => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the estimate.');
    } finally {
      setPending(false);
    }
  }

  return <section className="panel workspace-panel profit-panel" aria-labelledby="profit-heading">
    <div className="panel-heading">
      <div><h2 id="profit-heading">Estimated profit and loss</h2><p>Projected trade result based on Prudent’s assumptions.</p></div>
      {staff && estimate !== undefined && !editing && <button type="button" className="secondary" onClick={() => {
        setNotice(''); setError(''); setEditing(true);
      }}>{estimate ? 'Edit estimate' : 'Add estimate'}</button>}
    </div>
    {error && <p className="notice" role="alert">{error}</p>}
    {notice && <p className="monitoring-feedback" role="status">{notice}</p>}
    {editing && <form className="report-editor" onSubmit={save}>
      <div className="management-fields">
        <label>Expected tonnes sold<input name="quantity" type="number" required min=".001" max="999999999.999" step=".001"
          defaultValue={estimate?.expected_quantity_tonnes ?? ''} /></label>
        <label>Expected selling price per tonne (₦)<input name="price" type="number" required min="0" max="9999999999999.99" step=".01"
          defaultValue={nairaInput(estimate?.expected_price_kobo)} /></label>
        <label>Total attributable costs (₦)<input name="cost" type="number" required min="0" max="9999999999999.99" step=".01"
          defaultValue={nairaInput(estimate?.attributable_cost_kobo)} /></label>
      </div>
      <p className="hint">Include the costs of buying, processing, and delivering the goods that will be sold.</p>
      <div className="report-actions">
        <button className="secondary" type="button" disabled={pending} onClick={() => setEditing(false)}>Cancel</button>
        <button disabled={pending}>{pending ? 'Saving…' : 'Save estimate'}</button>
      </div>
    </form>}
    {estimate && <>
      <dl className="report-metrics">
        <div><dt>Projected revenue</dt><dd>{formatKobo(estimate.projected_revenue_kobo)}</dd></div>
        <div><dt>Estimated profit or loss</dt><dd>{formatKobo(estimate.projected_profit_kobo)}</dd></div>
        <div><dt>Estimated margin</dt><dd>{estimate.margin_pct == null ? 'Unavailable at zero revenue' : `${estimate.margin_pct}%`}</dd></div>
      </dl>
      <details>
        <summary>Assumptions and calculation</summary>
        <p>Revenue equals {Number(estimate.expected_quantity_tonnes).toLocaleString('en-NG', { maximumFractionDigits: 3 })} tonnes × {formatKobo(estimate.expected_price_kobo)} per tonne.</p>
        <p>Profit or loss equals projected revenue minus {formatKobo(estimate.attributable_cost_kobo)} in estimated costs. Margin equals that result divided by projected revenue, expressed as a percentage.</p>
      </details>
    </>}
    {estimate === null && !editing && <p className="empty-state">No profit estimate has been entered.</p>}
    {estimate === undefined && !error && <p role="status">Loading estimate…</p>}
  </section>;
}
