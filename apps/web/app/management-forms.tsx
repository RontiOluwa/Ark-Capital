'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { transactionApi, type Organization, type Transaction } from './transaction-api';

async function saveDetails(path: string, token: string, method: 'POST' | 'PATCH', data: object) {
  const response = await transactionApi(path, token, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.message === 'string' ? error.message : 'Unable to save. Please try again.');
  }
  return response.json() as Promise<{ id: string; emailSent?: boolean }>;
}

export function OrganizationProfileEditor({ token, kind, organization, onSaved }: {
  token: string; kind: Organization['kind']; organization?: Organization; onSaved: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const label = kind === 'investor' ? 'Investor' : 'Investee';
  const directory = kind === 'investor' ? '/investors' : '/investees';
  const invitation = organization?.invitation;

  async function resend() {
    if (!organization || pending) return;
    setPending(true);
    setError('');
    setFeedback('');
    try {
      const { emailSent } = await saveDetails(`/invitations/${organization.id}/resend`, token, 'POST', {});
      setFeedback(emailSent ? 'Invitation sent.' : 'Email delivery failed. You can resend the invitation.');
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to resend the invitation.');
    } finally {
      setPending(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    try {
      const { id } = await saveDetails(
        organization ? `/workspace/investees/${organization.id}` : '/invitations',
        token, organization ? 'PATCH' : 'POST', {
          id: reference, kind, email: fields.get('email'), name: fields.get('bizName'),
          sector: fields.get('sector'), description: fields.get('description'),
        },
      );
      setOpen(false);
      if (organization) setFeedback('Investee profile saved.');
      onSaved();
      if (!organization) router.push(`${directory}/${id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the organization.');
    } finally {
      setPending(false);
    }
  }

  return <section className="panel workspace-panel management-panel" aria-label={`${label} profile`}>
    <div className="panel-heading">
      <div><h2>{label} profile</h2>
        {organization?.sector && <p>{organization.sector}</p>}
      </div>
      {!open && (!organization || kind === 'investee') && <button type="button" className={organization ? 'secondary' : undefined} onClick={() => {
        setReference(crypto.randomUUID()); setError(''); setFeedback(''); setOpen(true);
      }}>{organization ? 'Edit profile' : `Add ${kind}`}</button>}
    </div>
    {!open && organization?.profile_description && <p className="report-observations">{organization.profile_description}</p>}
    {invitation && !open && <div className="invitation-summary">
      <div><strong>{invitation.email}</strong>
        <p>{invitation.accepted_at ? 'Account activated'
          : invitation.sent_at ? 'Invitation sent' : 'Invitation saved. Email delivery is pending.'}</p></div>
      {!invitation.accepted_at && <button className="secondary" disabled={pending} type="button"
        onClick={() => void resend()}>Resend invitation</button>}
    </div>}
    {feedback && <p role="status" className="monitoring-feedback">{feedback}</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {open && <form className="report-editor" onSubmit={save}>
      <div className="management-fields">
        <label>{kind === 'investor' ? 'Investor name' : 'Business name'}<input name="bizName" required maxLength={120} defaultValue={organization?.name} /></label>
        <label>Sector<input name="sector" maxLength={120} defaultValue={organization?.sector ?? ''} /></label>
      </div>
      {!organization && <label>Contact email<input name="email" type="email" required maxLength={254} /></label>}
      <label>Business description<textarea name="description" rows={3} maxLength={2000} defaultValue={organization?.profile_description ?? ''} /></label>
      <div className="report-actions">
        <button className="secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
        <button disabled={pending}>{pending ? 'Saving…' : organization ? 'Save investee profile' : 'Create and send invitation'}</button>
      </div>
    </form>}
  </section>;
}

export function TransactionPlanEditor({ token, transaction, onSaved }: {
  token: string; transaction: Transaction; onSaved: () => Promise<void>;
}) {
  const [plan, setPlan] = useState<Transaction | null>(null);
  const [additions, setAdditions] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan || pending) return;
    const fields = new FormData(event.currentTarget);
    const milestones = [...plan.transaction_milestones, ...additions.map(id => ({ id }))]
      .map(row => ({
        id: additions.includes(row.id) ? null : row.id,
        title: fields.get(`title-${row.id}`), dueDate: fields.get(`due-${row.id}`),
      }));

    setPending(true);
    setError('');
    try {
      await saveDetails(`/transactions/${plan.id}/plan`, token, 'PATCH', {
        version: plan.plan_version, name: fields.get('name'), commodity: fields.get('commodity'),
        commercialActivity: fields.get('activity'), plannedStartOn: fields.get('start'), plannedEndOn: fields.get('end'),
        targetTonnes: fields.get('target'), thresholdPct: fields.get('threshold'), milestones,
      });
      setPlan(null);
      setSaved(true);
      await onSaved().catch(() => setRefreshFailed(true));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the transaction plan.');
    } finally {
      setPending(false);
    }
  }

  if (!plan) return <div className="management-toolbar">
    <button className="secondary" type="button" disabled={pending || refreshFailed} onClick={() => {
      setPlan(transaction); setAdditions([]); setError(''); setSaved(false);
    }}>Edit transaction</button>
    {saved && <p role="status" className="monitoring-feedback">Transaction plan saved.</p>}
    {refreshFailed && <p role="alert" className="notice">Refresh the page to load the saved plan.</p>}
  </div>;

  const milestones = [...plan.transaction_milestones, ...additions.map(id => ({ id, title: '', due_date: '' }))];
  return <section className="panel workspace-panel management-panel">
    <div className="panel-heading"><div><h2>Edit transaction plan</h2><p>Update the commercial activity, timeline, and milestones.</p></div></div>
    <form className="report-editor" onSubmit={save}>
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="management-fields">
        <label>Transaction name<input name="name" required maxLength={120} defaultValue={plan.name} /></label>
        <label>Commodity<input name="commodity" required maxLength={80} defaultValue={plan.commodity} /></label>
        <label>Planned start date<input name="start" type="date" defaultValue={plan.planned_start_on ?? ''} /></label>
        <label>Planned end date<input name="end" type="date" defaultValue={plan.planned_end_on ?? ''} /></label>
        <label>Procurement target (tonnes)<input name="target" type="number" step=".001" min=".001"
          max="999999999.999" defaultValue={plan.procurement_target_tonnes ?? ''} /></label>
        <label>Shortfall alert threshold (%)<input name="threshold" type="number" step=".01" min=".01" max="100"
          defaultValue={plan.deviation_threshold_pct ?? ''} /></label>
      </div>
      <label>Commercial activity<textarea name="activity" rows={3} maxLength={2000} defaultValue={plan.commercial_activity ?? ''} /></label>
      <fieldset className="management-milestones">
        <legend>Planned milestones</legend>
        {milestones.map((milestone, index) => <div className="management-fields" key={milestone.id}>
          <label>Milestone {index + 1} name<input name={`title-${milestone.id}`} defaultValue={milestone.title} required maxLength={120} /></label>
          <label>Milestone {index + 1} due date<input name={`due-${milestone.id}`} type="date" defaultValue={milestone.due_date} required /></label>
          {additions.includes(milestone.id) && <button className="secondary" type="button" disabled={pending}
            onClick={() => setAdditions(rows => rows.filter(id => id !== milestone.id))}>Remove new milestone {index + 1}</button>}
        </div>)}
        <button className="secondary" type="button" disabled={pending || milestones.length >= 10}
          onClick={() => setAdditions(rows => [...rows, crypto.randomUUID()])}>Add milestone</button>
      </fieldset>
      <div className="report-actions">
        <button className="secondary" type="button" disabled={pending} onClick={() => setPlan(null)}>Cancel</button>
        <button disabled={pending}>{pending ? 'Saving…' : 'Save transaction plan'}</button>
      </div>
    </form>
  </section>;
}
