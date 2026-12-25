'use client';

import { createClient, type Session } from '@supabase/supabase-js';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { apiUrl, milestoneStatusLabel, transactionApi, visibleInvestorNames, type SetupOptions, type Transaction, type Workspace } from './transaction-api';
import { SetupForm } from './transactions/new/setup-form';
import { WorkspaceShell, type WorkspaceScreen } from './workspace-shell';
import { Dashboard, OrganizationDirectory, TransactionDirectory } from './workspace-views';
import { MonitoringPanel } from './monitoring-panel';
import { SignIn } from './sign-in';
import { FinancePanel } from './finance-panel';
import { ProfitPanel } from './profit-panel';
import { MarketPricePanel } from './market-price-panel';
import { TransactionPlanEditor } from './management-forms';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

type Result = {
  workspace?: Workspace;
  transaction?: Transaction;
  options?: SetupOptions;
  error?: string;
};

async function loadScreen(token: string, signal: AbortSignal, id?: string, setup?: boolean): Promise<Result> {
  const detailPath = setup ? '/transactions/setup-options' : id ? `/transactions/${encodeURIComponent(id)}` : null;
  const [workspaceResponse, detailResponse] = await Promise.all([
    transactionApi('/workspace', token, { signal }),
    detailPath ? transactionApi(detailPath, token, { signal }) : null,
  ]);
  if (workspaceResponse.status === 401) return { error: 'Your session has expired. Please sign out and sign in again.' };
  if (workspaceResponse.status === 403) return { error: 'Your account has no workspace membership.' };
  if (!workspaceResponse.ok) return { error: 'Unable to load your workspace. Please try again.' };
  const workspace: Workspace = await workspaceResponse.json();
  if (!detailResponse) return { workspace };
  if (detailResponse.status === 404) return { workspace, error: 'Transaction not found or unavailable to your account.' };
  if (!detailResponse.ok) {
    return { workspace, error: setup ? 'Unable to load transaction setup.' : 'Unable to load the transaction.' };
  }
  return setup ? { workspace, options: await detailResponse.json() } : { workspace, transaction: await detailResponse.json() };
}

const milestoneDate = Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeZone: 'UTC' });

function TransactionDetails({ transaction }: { transaction: Transaction }) {
  const milestones = [...(transaction.transaction_milestones ?? [])].sort((a, b) => a.due_date.localeCompare(b.due_date));
  return (
    <>
      <div className="page-heading"><h1>{transaction.name}</h1></div>
      <dl className="metric-grid panel">
        <div><dt>Commodity</dt><dd>{transaction.commodity}</dd></div>
        <div><dt>Investor</dt><dd>{visibleInvestorNames(transaction.financings) || '—'}</dd></div>
        <div><dt>Investee</dt><dd>{transaction.investee_name ?? transaction.investee?.name ?? '—'}</dd></div>
        {transaction.procurement_target_tonnes != null && (
          <div><dt>Procurement target</dt><dd>{Number(transaction.procurement_target_tonnes).toLocaleString('en-NG')} tonnes</dd></div>
        )}
        {transaction.deviation_threshold_pct != null && (
          <div><dt>Shortfall alert threshold</dt><dd>{transaction.deviation_threshold_pct}%</dd></div>
        )}
      </dl>
      {(transaction.commercial_activity || transaction.planned_start_on || transaction.planned_end_on) && (
        <section className="panel data-panel">
          <h2>Commercial activity and timeline</h2>
          {transaction.commercial_activity && <p className="report-observations">{transaction.commercial_activity}</p>}
          <dl className="report-metrics">
            {transaction.planned_start_on && <div><dt>Planned start</dt><dd>{milestoneDate.format(new Date(transaction.planned_start_on))}</dd></div>}
            {transaction.planned_end_on && <div><dt>Planned end</dt><dd>{milestoneDate.format(new Date(transaction.planned_end_on))}</dd></div>}
          </dl>
        </section>
      )}
      <div className="detail-grid">
        <section className="panel data-panel"><h2>Milestones</h2>
          {milestones.length ? (
            <ul className="detail-list">{milestones.map(milestone => (
              <li key={milestone.id}><span>{milestone.title}</span>
                <span className="milestone-summary">
                  <time dateTime={milestone.due_date}>{milestoneDate.format(new Date(milestone.due_date))}</time>
                  <small>{milestone.progress
                    ? `${milestoneStatusLabel[milestone.progress.status]} · Revision ${milestone.progress.revision}`
                    : 'No published progress'}</small>
                </span></li>
            ))}</ul>
          ) : <p className="hint">No milestones have been set for this transaction.</p>}
        </section>
      </div>
    </>
  );
}

export function Portfolio({ id, setup = false, screen = 'dashboard', organizationId }: {
  id?: string; setup?: boolean; screen?: WorkspaceScreen; organizationId?: string;
}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [authError, setAuthError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ token: string; id?: string; setup: boolean; attempt: number; result: Result }>();
  const token = session?.access_token;

  useEffect(() => {
    const listener = supabase?.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT') setLoaded(undefined);
      setSession(nextSession);
    });
    return () => listener?.data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!token || !apiUrl) return;
    const accessToken = token;
    const controller = new AbortController();
    async function load() {
      try {
        const result = await loadScreen(accessToken, controller.signal, id, setup);
        if (!controller.signal.aborted) setLoaded({ token: accessToken, id, setup, attempt, result });
      } catch {
        if (!controller.signal.aborted) {
          setLoaded({ token: accessToken, id, setup, attempt, result: { error: 'Unable to connect. Please try again.' } });
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [token, id, setup, attempt]);

  async function authenticate(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!supabase || pending) return;
    setAuthError('');
    setPending(true);
    try {
      const form = event ? new FormData(event.currentTarget) : null;
      const { error } = form
        ? await supabase.auth.signInWithPassword({
            email: String(form.get('email')).trim(),
            password: String(form.get('password')),
          })
        : await supabase.auth.signOut({ scope: 'local' });
      if (error) {
        setAuthError(form && error.code === 'invalid_credentials'
          ? 'Check your email and password and try again.'
          : 'Unable to complete the request. Please try again.');
      }
    } catch {
      setAuthError('Unable to connect. Please try again.');
    } finally {
      setPending(false);
    }
  }

  if (!supabase || !apiUrl) return <p role="alert">The portal is unavailable because its configuration is incomplete.</p>;
  if (session === undefined) return <p role="status">Checking your session…</p>;
  if (!session) return <SignIn pending={pending} error={authError} onSignIn={event => void authenticate(event)} />;

  async function refreshTransaction() {
    if (!id || !token) return;
    const response = await transactionApi(`/transactions/${encodeURIComponent(id)}`, token);
    if (!response.ok) throw new Error('Unable to refresh transaction details.');
    const transaction: Transaction = await response.json();
    setLoaded(current => current?.id === id && current.token === token
      ? { ...current, result: { ...current.result, transaction } } : current);
  }

  const result = loaded && loaded.token === token && loaded.id === id && loaded.setup === setup
    ? loaded.result
    : undefined;

  return (
    <WorkspaceShell role={result?.workspace?.organization.kind} screen={id || setup ? 'transactions' : screen}
      pending={pending} email={session.user.email} onSignOut={() => void authenticate()}>
      {(id || setup) && <Link className="back-link" href="/transactions">← All {result?.workspace?.organization.kind === 'investor' ? 'investments' : 'transactions'}</Link>}
      {authError && <p className="notice" role="alert">{authError}</p>}
      {!result ? <p role="status">Loading your workspace…</p> : result.error ? (
        <section className="panel data-panel">
          <h1>{id || setup ? 'Transaction unavailable' : 'Transactions'}</h1>
          <p className="notice" role="alert">{result.error}</p>
          <button className="secondary" onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </section>
      ) : result.options ? (
        result.options.canCreate ? <SetupForm organizations={result.options.organizations} token={session.access_token} /> : (
          <section className="panel data-panel">
            <h1>Transaction setup unavailable</h1>
            <p className="notice" role="alert">Only Prudent staff can create transactions.</p>
          </section>
        )
      ) : result.transaction ? <>
        <TransactionDetails transaction={result.transaction} />
        {result.workspace?.organization.kind === 'staff' && <TransactionPlanEditor key={`plan-${result.transaction.id}`}
          transaction={result.transaction} token={session.access_token} onSaved={refreshTransaction} />}
        <MarketPricePanel key={`market-${result.transaction.id}-${result.transaction.commodity}`}
          transactionId={result.transaction.id} commodity={result.transaction.commodity} token={session.access_token} />
        <FinancePanel key={`finance-${result.transaction.id}`} transactionId={result.transaction.id} token={session.access_token}
          staff={result.workspace?.organization.kind === 'staff'} />
        <ProfitPanel key={`profit-${result.transaction.id}`} transactionId={result.transaction.id} token={session.access_token}
          staff={result.workspace?.organization.kind === 'staff'} />
        <MonitoringPanel key={result.transaction.id} transactionId={result.transaction.id} token={session.access_token}
          staff={result.workspace?.organization.kind === 'staff'} milestones={result.transaction.transaction_milestones}
          onPublished={refreshTransaction} />
      </>
        : result.workspace && (
          screen === 'transactions' ? <TransactionDirectory workspace={result.workspace} />
            : screen === 'investors' || screen === 'investees'
              ? <OrganizationDirectory workspace={result.workspace} kind={screen === 'investors' ? 'investor' : 'investee'} organizationId={organizationId}
                token={session.access_token} onSaved={() => setAttempt(value => value + 1)} />
              : <Dashboard workspace={result.workspace} />
        )}
    </WorkspaceShell>
  );
}
