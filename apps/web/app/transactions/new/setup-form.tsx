'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { transactionApi, type Organization } from '../../transaction-api';

export function SetupForm({ organizations, token }: { organizations: Organization[]; token: string }) {
  const router = useRouter();
  const [milestones, setMilestones] = useState([0]);
  const nextMilestone = useRef(1);
  const reference = useRef<string>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const investees = organizations.filter(row => row.kind === 'investee');
  const investors = organizations.filter(row => row.kind === 'investor');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    reference.current ??= crypto.randomUUID();
    setPending(true);
    setError('');
    try {
      const response = await transactionApi('/transactions', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: reference.current,
          name: field('name'),
          commodity: field('commodity'),
          investeeId: field('investeeId'),
          investorId: field('investorId'),
          capitalNaira: field('capitalNaira'),
          commercialActivity: field('commercialActivity'),
          plannedStartOn: field('plannedStartOn'),
          plannedEndOn: field('plannedEndOn'),
          targetTonnes: field('targetTonnes'),
          thresholdPct: field('thresholdPct'),
          milestones: milestones.map(id => ({
            title: field(`title-${id}`),
            dueDate: field(`date-${id}`),
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(response.status === 409
          ? 'This transaction was already saved. Return to the transaction list to open it.'
          : typeof result.message === 'string' ? result.message : 'Unable to save the transaction.');
        return;
      }
      router.replace(`/transactions/${encodeURIComponent(result.id)}`);
    } catch {
      setError('Could not confirm the save. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>New transaction</h1>
        <p>Assign funding and define what Prudent will monitor.</p>
      </div>
      {!investors.length || !investees.length ? (
        <p role="alert">An investor and investee organization must exist before you can create a transaction.</p>
      ) : (
        <form className="setup-form" onSubmit={save}>
          <fieldset className="panel form-section" disabled={pending}>
            <legend>Transaction details</legend>
            <div className="form-grid">
              <label>Transaction name <input name="name" placeholder="e.g. Alpha sesame procurement" maxLength={120} required /></label>
              <label>Commodity <input name="commodity" placeholder="e.g. Sesame" maxLength={80} required /></label>
              <label><span id="investee-label">Investee</span><select aria-labelledby="investee-label" name="investeeId" defaultValue="" required>
                <option value="" disabled>Select an investee</option>
                {investees.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label><span id="investor-label">Investor</span><select aria-labelledby="investor-label" name="investorId" defaultValue="" required>
                <option value="" disabled>Select an investor</option>
                {investors.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label>Capital deployed (₦) <input name="capitalNaira" type="number" min="0.01" max="9999999999999.99" step="0.01" placeholder="100000000" required /></label>
            </div>
          </fieldset>
          <fieldset className="panel form-section" disabled={pending}>
            <legend>Commercial plan</legend>
            <div className="form-grid">
              <label>Planned start date <input name="plannedStartOn" type="date" min="0001-01-01" max="9999-12-31" /></label>
              <label>Planned end date <input name="plannedEndOn" type="date" min="0001-01-01" max="9999-12-31" /></label>
            </div>
            <label>Commercial activity <textarea name="commercialActivity" rows={3} maxLength={2000}
              placeholder="e.g. Procure, clean and dispatch sesame" /></label>
            <p className="hint">Optional. Add the expected work and timeline if they are agreed.</p>
          </fieldset>
          <fieldset className="panel form-section" disabled={pending}>
            <legend>Monitoring targets</legend>
            <div className="form-grid">
              <label>Procurement target (tonnes) <input name="targetTonnes" type="number" min="0.001" max="999999999.999" step="0.001" placeholder="100" required /></label>
              <label>Shortfall alert threshold (%) <input name="thresholdPct" type="number" min="0.01" max="100" step="0.01" placeholder="10" aria-describedby="threshold-hint" required /></label>
            </div>
            <p id="threshold-hint" className="hint">Set the percentage shortfall that warrants an alert.</p>
          </fieldset>
          <fieldset className="panel form-section" disabled={pending}>
            <legend>Milestones</legend>
            {milestones.map((id, index) => (
              <div key={id} className="milestone-row">
                <label>Milestone {index + 1} name <input name={`title-${id}`} placeholder="e.g. Complete procurement" maxLength={120} required /></label>
                <label>Due date <input name={`date-${id}`} type="date" min="0001-01-01" max="9999-12-31" required /></label>
                {milestones.length > 1 && (
                  <button className="secondary" type="button" aria-label={`Remove milestone ${index + 1}`}
                    onClick={() => setMilestones(milestones.filter(key => key !== id))}>Remove</button>
                )}
              </div>
            ))}
            {milestones.length < 10 && (
              <button className="secondary" type="button"
                onClick={() => {
                  const id = nextMilestone.current++;
                  setMilestones(current => [...current, id]);
                }}>+ Add milestone</button>
            )}
          </fieldset>
          {error && <p className="notice" role="alert">{error}</p>}
          <div className="form-actions">
            <Link className="button secondary" href="/transactions">Cancel</Link>
            <button disabled={pending}>{pending ? 'Saving…' : 'Create transaction'}</button>
          </div>
        </form>
      )}
    </>
  );
}
