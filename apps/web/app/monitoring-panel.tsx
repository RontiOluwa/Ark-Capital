'use client';

import { ClipboardCheck, Download, FileText } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { milestoneStatusLabel, transactionApi, type Milestone, type MilestoneStatus } from './transaction-api';

type Report = {
  id: string;
  revision: number;
  status: 'draft' | 'verified' | 'published';
  observations: string;
  actual_tonnes: number;
  additional_tonnes?: number | null;
  target_tonnes: number | null;
  threshold_pct: number | null;
  verified_at: string | null;
  published_at: string | null;
  alerts: { shortfall_pct: number; mitigations?: Mitigation[] } | null;
  milestone_progress: { milestone_id: string; milestone_title: string; due_on: string; status: MilestoneStatus }[];
  audit: { id: string; action: string; occurred_at: string }[];
};
type Evidence = { key: string; name: string };
type Mitigation = { id: string; recommendation: string; mitigation_action: string | null; created_at: string };
const dateTime = Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' });
const milestoneDate = Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeZone: 'UTC' });
const statusLabel = { draft: 'Draft', verified: 'Verified', published: 'Published' };

async function requireSuccess(response: Response, fallback: string) {
  if (response.ok) return response;
  const error = await response.json().catch(() => null);
  throw new Error(typeof error?.message === 'string' ? error.message : fallback);
}

function RiskRecommendations({ path, token, canRecommend, historical, entries = [], onSaved }: {
  path: string; token: string; canRecommend: boolean; historical: boolean; entries?: Mitigation[]; onSaved: () => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const reference = useRef<string>(null);
  const ordered = [...entries].sort((a, b) => b.created_at.localeCompare(a.created_at));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canRecommend) return;
    const fields = new FormData(event.currentTarget);
    reference.current ??= crypto.randomUUID();
    setSaving(true);
    setError('');
    try {
      const response = await transactionApi(path, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: reference.current,
          recommendation: fields.get('recommendation'),
          mitigationAction: fields.get('mitigationAction'),
        }),
      });
      await requireSuccess(response, 'Unable to post the recommendation.');
      reference.current = null;
      setFormOpen(false);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to post the recommendation.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="risk-recommendations">
      <div className="panel-heading">
        <div>
          <h4>Mitigation recommendations</h4>
          <p>{historical ? 'Recommendations are closed on this earlier revision.' : 'Shared with the assigned investor and investee.'}</p>
        </div>
        {canRecommend && !formOpen && <button type="button" className="secondary" onClick={() => setFormOpen(true)}>Add recommendation</button>}
      </div>
      {canRecommend && formOpen && (
        <form className="report-editor" onSubmit={save}>
          <label>Recommendation <textarea name="recommendation" required maxLength={2000} rows={3}
            placeholder="What should the assigned parties do about this risk?" /></label>
          <label>Mitigation action (optional) <textarea name="mitigationAction" maxLength={2000} rows={2}
            placeholder="Record any action already taken." /></label>
          {error && <p className="notice" role="alert">{error}</p>}
          <div className="report-actions">
            <button className="secondary" type="button" disabled={saving}
              onClick={() => { reference.current = null; setError(''); setFormOpen(false); }}>Cancel</button>
            <button type="submit" disabled={saving}>{saving ? 'Posting…' : 'Post recommendation'}</button>
          </div>
        </form>
      )}
      {ordered.length ? <ul className="mitigation-list">
        {ordered.map(entry => <li key={entry.id}>
          <p className="mitigation-text">{entry.recommendation}</p>
          {entry.mitigation_action && <p className="mitigation-text"><strong>Action taken</strong> {entry.mitigation_action}</p>}
          <small>Prudent staff · <time dateTime={entry.created_at}>{dateTime.format(new Date(entry.created_at))}</time></small>
        </li>)}
      </ul> : (!canRecommend || !formOpen) && <p className="hint">No recommendations were posted for this alert.</p>}
    </section>
  );
}

function EvidenceList({ path, token, editable }: { path: string; token: string; editable: boolean }) {
  const [files, setFiles] = useState<Evidence[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void transactionApi(path, token, { signal: controller.signal })
      .then(response => requireSuccess(response, 'Unable to load evidence.'))
      .then(response => response.json())
      .then(data => { if (!controller.signal.aborted) setFiles(data); })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFiles([]);
          setError('Unable to load evidence. Refresh the page to try again.');
        }
      });
    return () => controller.abort();
  }, [path, token, attempt]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('file');
    setError('');
    if (!(file instanceof File) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      setError('Choose a file up to 5 MB.');
      return;
    }
    setBusy(true);
    try {
      const response = await transactionApi(path, token, { method: 'POST', body: data });
      await requireSuccess(response, 'Unable to attach the file.');
      form.reset();
      setAttempt(value => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to attach the file.');
    } finally {
      setBusy(false);
    }
  }

  async function download(file: Evidence) {
    setError('');
    try {
      const response = await transactionApi(`${path}/${encodeURIComponent(file.key)}`, token);
      await requireSuccess(response, 'Unable to download evidence.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to download evidence.');
    }
  }

  return (
    <div className="evidence-block">
      <h4>Evidence</h4>
      {!files ? <p role="status">Loading evidence…</p> : files.length ? (
        <ul className="evidence-list">{files.map(file => (
          <li key={file.key}><button type="button" className="secondary" onClick={() => void download(file)}>
            <Download size={16} aria-hidden="true" />{file.name}
          </button></li>
        ))}</ul>
      ) : <p className="hint">No evidence attached.</p>}
      {editable && <form className="evidence-form" onSubmit={upload}>
        <label>Evidence file <input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg" required disabled={busy}
          aria-describedby="evidence-types" /></label>
        <button type="submit" className="secondary" disabled={busy}>{busy ? 'Attaching…' : 'Attach evidence'}</button>
        <p id="evidence-types" className="hint">PDF, PNG, or JPEG, up to 5 MB.</p>
      </form>}
      {error && <p className="notice" role="alert">{error}</p>}
    </div>
  );
}

export function MonitoringPanel({ transactionId, token, staff, milestones, onPublished }: {
  transactionId: string; token: string; staff: boolean; milestones: Milestone[]; onPublished: () => Promise<void>;
}) {
  const [reports, setReports] = useState<Report[]>();
  const [editing, setEditing] = useState<'new' | Report | null>(null);
  const [quantityMode, setQuantityMode] = useState<'additional' | 'total'>('total');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const path = `/transactions/${transactionId}/monitoring`;

  useEffect(() => {
    const controller = new AbortController();
    void transactionApi(path, token, { signal: controller.signal })
      .then(response => requireSuccess(response, 'Unable to load reports.'))
      .then(response => response.json())
      .then(rows => { if (!controller.signal.aborted) setReports(rows); })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load reports. Refresh the page to try again.'); });
    return () => controller.abort();
  }, [path, token, attempt]);

  const active = reports?.find(report => report.status !== 'published');
  const published = reports?.find(report => report.status === 'published');
  const draftStartingPoint = editing === 'new' ? null : editing;
  const startingQuantity = quantityMode === 'additional'
    ? draftStartingPoint?.additional_tonnes
    : draftStartingPoint?.actual_tonnes ?? published?.actual_tonnes;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || pending) return;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setError('');
    setMessage('');
    try {
      const editingId = editing === 'new' ? null : editing.id;
      const response = await transactionApi(editingId ? `${path}/${editingId}` : path, token, {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          observations: fields.get('observations'), actualTonnes: fields.get('actualTonnes'), quantityMode,
          milestoneProgress: milestones.flatMap(milestone => {
            const status = fields.get(`milestone-${milestone.id}`);
            return status ? [{ id: milestone.id, status }] : [];
          }),
        }),
      });
      await requireSuccess(response, 'Unable to save the draft.');
      setEditing(null);
      setMessage('Draft saved.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save the draft.');
    } finally {
      setPending(false);
      setAttempt(value => value + 1);
    }
  }

  async function advance(reportId: string, action: 'verify' | 'publish') {
    if (pending) return;
    setMessage('');
    setError('');
    setPending(true);
    try {
      const response = await transactionApi(`${path}/${reportId}/actions/${action}`, token, { method: 'POST' });
      await requireSuccess(response, 'Unable to update the report.');
      setMessage(action === 'verify' ? 'Report verified. It is ready to publish.' : 'Report published to the assigned parties.');
      if (action === 'publish') {
        await onPublished().catch(() => setError('Refresh the page to load the latest published milestone progress.'));
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to update the report.');
    } finally {
      setPending(false);
      setAttempt(value => value + 1);
    }
  }

  return (
    <section className="panel workspace-panel monitoring-panel" aria-labelledby="monitoring-heading">
      <div className="panel-heading">
        <div><h2 id="monitoring-heading">Monitoring reports</h2>
          <p>{staff ? 'Record findings, attach evidence, then verify and publish each revision.' : 'Verified findings shared by Prudent.'}</p></div>
        {staff && reports && !active && !editing && (
          <button type="button" onClick={() => { setError(''); setMessage(''); setQuantityMode(published ? 'additional' : 'total'); setEditing('new'); }}>
            {published ? 'Start amendment' : 'New monitoring report'}
          </button>
        )}
      </div>
      {message && <p className="monitoring-feedback" role="status">{message}</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      {!reports && !error && <p role="status">Loading reports…</p>}
      {editing && (
        <form className="report-editor" onSubmit={save}>
          <label>Observations <textarea name="observations" required maxLength={4000} rows={4}
            defaultValue={draftStartingPoint?.observations ?? ''} /></label>
          {published && <>
            <p className="hint">Previously verified and published: {published.actual_tonnes} tonnes.</p>
            <label>Procurement entry type
              <select value={quantityMode} onChange={event => setQuantityMode(event.target.value === 'additional' ? 'additional' : 'total')}>
                <option value="additional">Additional procurement</option>
                <option value="total">Corrected cumulative total</option>
              </select>
            </label>
          </>}
          <label>{quantityMode === 'additional' ? 'Additional procurement (tonnes)'
            : published ? 'Cumulative procurement (tonnes)' : 'Actual procurement (tonnes)'}
            <input key={quantityMode} name="actualTonnes" type="number" min="0" max="999999999.999"
              step=".001" required defaultValue={startingQuantity ?? ''} />
          </label>
          {milestones.length > 0 && <fieldset className="management-milestones">
            <legend>Milestone progress</legend>
            <p className="hint">Select the milestones you inspected. Changes appear in the transaction after publication.</p>
            <div className="management-fields">
              {milestones.map(milestone => <label key={milestone.id}>
                {milestone.title} progress
                <select name={`milestone-${milestone.id}`} defaultValue={editing === 'new' ? ''
                  : editing.milestone_progress.find(update => update.milestone_id === milestone.id)?.status ?? ''}>
                  <option value="">No update</option>
                  {Object.entries(milestoneStatusLabel).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>)}
            </div>
          </fieldset>}
          <div className="report-actions">
            <button className="secondary" type="button" disabled={pending} onClick={() => setEditing(null)}>Cancel</button>
            <button disabled={pending}>{pending ? 'Saving…' : 'Save draft'}</button>
          </div>
        </form>
      )}
      {reports?.length === 0 && !editing && <p className="empty-state">{staff ? 'No reports have been recorded.' : 'No monitoring reports have been published.'}</p>}
      {reports?.map(report => (
        <article className="monitoring-report" key={report.id}>
          <header className="report-header">
            <h3><FileText size={19} aria-hidden="true" />Revision {report.revision}</h3>
            <span className={`report-badge ${report.status}`}>{statusLabel[report.status]}</span>
          </header>
          {report.published_at && <p className="hint">Published {dateTime.format(new Date(report.published_at))}</p>}
          <p className="report-observations">{report.observations}</p>
          <dl className="report-metrics">
            {report.target_tonnes != null && <div><dt>Procurement target</dt><dd>{report.target_tonnes} tonnes</dd></div>}
            <div><dt>{report.status === 'draft' ? 'Recorded procurement' : 'Verified procurement'}</dt><dd>{report.actual_tonnes} tonnes</dd></div>
            {report.additional_tonnes != null && <div><dt>Additional procurement this revision</dt><dd>{report.additional_tonnes} tonnes</dd></div>}
          </dl>
          {report.id === published?.id && report.target_tonnes != null && report.actual_tonnes >= report.target_tonnes
            && <p className="monitoring-feedback"><strong>Procurement target met</strong></p>}
          {report.alerts && <>
            <p className={report.id === published?.id ? 'report-alert' : 'report-alert historical-alert'}>
              {report.id !== published?.id && <>Historical alert · </>}
              <strong>{report.alerts.shortfall_pct}% procurement shortfall</strong>
              {report.threshold_pct != null && <> · {report.threshold_pct}% alert threshold</>}</p>
            <RiskRecommendations path={`${path}/${report.id}/recommendations`} token={token}
              canRecommend={staff && report.id === published?.id} historical={report.id !== published?.id}
              entries={report.alerts.mitigations} onSaved={() => {
                setMessage('Recommendation posted.');
                setAttempt(value => value + 1);
              }} />
          </>}
          {report.milestone_progress.length > 0 && <div className="report-milestones">
            <h4>Milestone findings</h4>
            <ul className="detail-list">{report.milestone_progress.map(update => <li key={update.milestone_id}>
              <span>{update.milestone_title}<small>Due {milestoneDate.format(new Date(update.due_on))}</small></span>
              <strong>{milestoneStatusLabel[update.status]}</strong>
            </li>)}</ul>
          </div>}
          <EvidenceList path={`${path}/${report.id}/evidence`} token={token} editable={staff && report.status === 'draft'} />
          {staff && !editing && report.status !== 'published' && <div className="report-actions">
            {report.status === 'draft' ? <>
              <button className="secondary" type="button" disabled={pending} onClick={() => { setMessage(''); setQuantityMode(report.additional_tonnes == null ? 'total' : 'additional'); setEditing(report); }}>Edit draft</button>
              <button type="button" disabled={pending} onClick={() => void advance(report.id, 'verify')}>
                <ClipboardCheck size={18} aria-hidden="true" />Verify report
              </button>
            </> : <button type="button" disabled={pending} onClick={() => void advance(report.id, 'publish')}>Publish report</button>}
          </div>}
          {staff && !!report.audit.length && <details className="report-audit">
            <summary>Audit history</summary>
            <ol>{report.audit.map(event => <li key={event.id}>
              <strong>{event.action}</strong><time dateTime={event.occurred_at}>{dateTime.format(new Date(event.occurred_at))}</time>
            </li>)}</ol>
          </details>}
        </article>
      ))}
    </section>
  );
}
