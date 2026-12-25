'use client';

import { ArrowRight, Building2, CalendarClock, ChartNoAxesCombined, CircleAlert, Layers3, LayoutDashboard, ListFilter, Plus, Search, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { visibleInvestorNames, type Organization, type Workspace, type WorkspaceTransaction } from './transaction-api';
import { OrganizationProfileEditor } from './management-forms';
import { formatKobo, repaymentPercent, sumBalances } from './finance-format';

const dateFormat = Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const currency = Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });

const capital = (transaction: WorkspaceTransaction) => transaction.financings.reduce((sum, item) => sum + item.capital_deployed_kobo, 0);

// The workspace query supplies published revisions only, including for staff summaries.
function latestReport(transaction: WorkspaceTransaction) {
  return transaction.monitoring_reports.reduce<WorkspaceTransaction['monitoring_reports'][number] | undefined>(
    (latest, report) => !latest || report.revision > latest.revision ? report : latest,
    undefined,
  );
}

function TransactionRows({ transactions }: { transactions: WorkspaceTransaction[] }) {
  return transactions.length ? (
    <div className="transaction-table">
      <div className="transaction-table-heading" aria-hidden="true">
        <span>Transaction</span><span>Investor</span><span>Investee</span><span>Commodity</span><span>Latest monitoring</span>
      </div>
      <ul className="workspace-rows transaction-rows" aria-label="Transactions">
      {transactions.map(transaction => {
        const report = latestReport(transaction);
        return (
        <li key={transaction.id}>
          <Link href={`/transactions/${transaction.id}`} aria-label={transaction.name}
            aria-describedby={`${transaction.id}-investor ${transaction.id}-investee`}>
            <span className="transaction-label">
              <span className="row-icon"><Layers3 size={17} aria-hidden="true" /></span>
              <span className="row-main"><strong>{transaction.name}</strong></span>
            </span>
            <span className="transaction-party investor-party" id={`${transaction.id}-investor`}>
              <span>Investor</span>{visibleInvestorNames(transaction.financings) || '—'}
            </span>
            <span className="transaction-party investee-party" id={`${transaction.id}-investee`}>
              <span>Investee</span>{transaction.investee_name ?? '—'}
            </span>
            <span className="commodity-label">{transaction.commodity}</span>
            <span className={`transaction-monitoring${report ? ' is-verified' : ''}`}>
              {report ? `${report.actual_tonnes} tonnes verified` : 'No published report'}
            </span>
            <ArrowRight className="row-chevron" aria-hidden="true" size={17} />
          </Link>
        </li>
        );
      })}
      </ul>
    </div>
  ) : <p className="empty-state">No transactions to display.</p>;
}

function Upcoming({ workspace }: { workspace: Workspace }) {
  const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short' }).format(new Date());
  const milestones = workspace.transactions.flatMap(transaction =>
    transaction.transaction_milestones.map(milestone => ({ ...milestone, transaction })))
    .filter(milestone => milestone.due_date >= today)
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 5);

  return (
    <section className="panel workspace-panel milestones-panel">
      <div className="panel-heading"><div><h2>Upcoming milestones</h2><p>Next due dates across your transactions</p></div><CalendarClock size={21} aria-hidden="true" /></div>
      {milestones.length ? (
        <ul className="workspace-rows">
          {milestones.map(milestone => <li key={milestone.id}><Link href={`/transactions/${milestone.transaction.id}`}>
            <span className="row-main"><strong>{milestone.title}</strong><small>{milestone.transaction.name}</small></span>
            <time dateTime={milestone.due_date}>{dateFormat.format(new Date(milestone.due_date))}</time>
          </Link></li>)}
        </ul>
      ) : <p className="empty-state">No upcoming milestones have been scheduled.</p>}
    </section>
  );
}

function Commodities({ transactions }: { transactions: WorkspaceTransaction[] }) {
  const counts = new Map<string, { name: string; count: number }>();
  transactions.forEach(transaction => {
    const key = transaction.commodity.trim().toLowerCase();
    const existing = counts.get(key);
    counts.set(key, { name: existing?.name ?? transaction.commodity, count: (existing?.count ?? 0) + 1 });
  });
  const ranking = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 10);
  return (
    <section className="panel workspace-panel commodity-panel">
      <div className="panel-heading"><div><h2>Top commodities</h2><p>Up to 10, ranked by transaction count</p></div><ChartNoAxesCombined size={21} aria-hidden="true" /></div>
      {ranking.length ? (
        <ul className="chart-list" aria-label="Commodity ranking">
          {ranking.map((row, index) => <li key={row.name} className={`commodity-rank-${index % 3}`}><Link href={`/transactions?commodity=${encodeURIComponent(row.name)}`}>
            <span className="chart-label"><strong>{row.name}</strong><span>{row.count} {row.count === 1 ? 'transaction' : 'transactions'}</span></span>
            <span className="bar-track" aria-hidden="true"><span style={{ width: `${100 * row.count / ranking[0].count}%` }} /></span>
          </Link></li>)}
        </ul>
      ) : <p className="empty-state">Commodities will appear when transactions are added.</p>}
    </section>
  );
}

function Funding({ workspace }: { workspace: Workspace }) {
  const amounts = workspace.transactions.map(transaction => ({
    transaction, ...sumBalances((workspace.balances ?? []).filter(row => row.transaction_id === transaction.id)),
  })).filter(item => item.deployed > 0n).sort((a, b) => a.deployed > b.deployed ? -1 : a.deployed < b.deployed ? 1 : 0);
  return (
    <section className="panel workspace-panel">
      <div className="panel-heading"><div><h2>Funding and repayments</h2><p>Share of principal repaid on each investment</p></div><Wallet size={21} aria-hidden="true" /></div>
      {amounts.length ? (
        <ul className="chart-list" aria-label="Repayment progress by investment">
          {amounts.map(({ transaction, deployed, repaid, outstanding }) => {
            const percent = repaymentPercent(repaid, deployed);
            return (
              <li key={transaction.id}><Link href={`/transactions/${transaction.id}`}>
                <span className="chart-label"><strong>{transaction.name}</strong><span>{formatKobo(deployed)} deployed</span></span>
                <span className="bar-track repayment-bar" aria-hidden="true">
                  <span className="repaid" style={{ width: `${percent}%` }} />
                </span>
                <span className="chart-label"><span>{formatKobo(repaid)} repaid ({percent}%)</span><span>{formatKobo(outstanding)} outstanding</span></span>
              </Link></li>
            );
          })}
        </ul>
      ) : <p className="empty-state">No deployed capital has been recorded.</p>}
    </section>
  );
}

function ProcurementAlerts({ transactions }: { transactions: WorkspaceTransaction[] }) {
  const flagged = transactions.flatMap(transaction => {
    const alert = latestReport(transaction)?.monitoring_alerts;
    return alert ? [{ transaction, alert }] : [];
  });
  if (!flagged.length) return null;
  return (
    <section id="procurement-alerts" className="panel workspace-panel procurement-alerts">
      <div className="panel-heading"><div><h2>Procurement shortfalls</h2><p>From the latest published report for each transaction</p></div>
        <CircleAlert size={21} aria-hidden="true" /></div>
      <ul className="workspace-rows">{flagged.map(({ transaction, alert }) => <li key={transaction.id}>
        <Link href={`/transactions/${transaction.id}`}><span className="row-main"><strong>{transaction.name}</strong></span>
          <span className="report-badge risk">{alert.shortfall_pct}% shortfall</span><ArrowRight aria-hidden="true" size={17} /></Link>
      </li>)}</ul>
    </section>
  );
}

export function Dashboard({ workspace }: { workspace: Workspace }) {
  const { kind, name } = workspace.organization;
  const staff = kind === 'staff';
  const investor = kind === 'investor';
  const alertCount = workspace.transactions.filter(transaction => latestReport(transaction)?.monitoring_alerts).length;
  const totals = sumBalances(workspace.balances ?? []);
  const stats = [
    { label: investor ? 'Investments' : 'Transactions', value: workspace.transactions.length, url: '/transactions', icon: Layers3, tone: 'blue' },
    ...(staff ? [
      { label: 'Investors', value: workspace.organizations.filter(org => org.kind === 'investor').length, url: '/investors', icon: Users, tone: 'violet' },
      { label: 'Investees', value: workspace.organizations.filter(org => org.kind === 'investee').length, url: '/investees', icon: Building2, tone: 'cyan' },
    ] : []),
  ];

  return (
    <>
      <div className="overview-heading">
        <div><h1>{staff ? 'Portfolio dashboard' : investor ? 'Investment overview' : 'Transaction overview'}</h1>
          <p>{staff ? 'Monitor transactions, procurement risks, and upcoming milestones.' : name}</p></div>
        {staff && <Link className="button primary-action" href="/transactions/new"><Plus size={16} aria-hidden="true" />New transaction</Link>}
      </div>
      <div className="overview-stats">
        {stats.map(({ label, value, url, icon: Icon, tone }) => <Link key={label} className="panel stat-card" href={url}>
          <span className={`stat-icon ${tone}`}><Icon size={20} aria-hidden="true" /></span>
          <ArrowRight className="stat-arrow" size={17} aria-hidden="true" />
          <span className="stat-copy"><strong>{value}</strong><span className="stat-label">{label}</span></span>
        </Link>)}
        {alertCount ? <a className="panel stat-card" href="#procurement-alerts">
          <span className="stat-icon amber"><CircleAlert size={20} aria-hidden="true" /></span>
          <ArrowRight className="stat-arrow" size={17} aria-hidden="true" />
          <span className="stat-copy"><strong>{alertCount}</strong><span className="stat-label">Current shortfalls</span></span>
        </a> : <div className="panel stat-card">
          <span className="stat-icon mint"><CircleAlert size={20} aria-hidden="true" /></span>
          <span className="stat-copy"><strong>0</strong><span className="stat-label">Current shortfalls</span></span>
        </div>}
      </div>
      {workspace.balances && <dl className="metric-grid panel portfolio-funding" aria-label="Portfolio principal">
        <div><dt>Capital deployed</dt><dd>{formatKobo(totals.deployed)}</dd></div>
        <div><dt>Principal repaid</dt><dd>{formatKobo(totals.repaid)}</dd></div>
        <div><dt>Outstanding principal</dt><dd>{formatKobo(totals.outstanding)}</dd></div>
      </dl>}
      <ProcurementAlerts transactions={workspace.transactions} />
      <div className="overview-grid">
        {staff ? <Commodities transactions={workspace.transactions} /> : <Funding workspace={workspace} />}
        <Upcoming workspace={workspace} />
      </div>
      <section className="panel workspace-panel">
        <div className="panel-heading"><div><h2>{investor ? 'Your investments' : 'Transactions'}</h2><p>{workspace.transactions.length} in your workspace</p></div>
          <Link href="/transactions">View all <ArrowRight size={16} aria-hidden="true" /></Link></div>
        <TransactionRows transactions={workspace.transactions.slice(0, 5)} />
      </section>
    </>
  );
}

export function TransactionDirectory({ workspace }: { workspace: Workspace }) {
  const params = useSearchParams();
  const initialCommodity = params.get('commodity') ?? '';
  return <TransactionFilters key={initialCommodity} workspace={workspace} initialCommodity={initialCommodity} />;
}

function TransactionFilters({ workspace, initialCommodity }: { workspace: Workspace; initialCommodity: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(initialCommodity);
  const terms = new Map(workspace.transactions.map(item => [item.commodity.toLowerCase(), item.commodity]));
  const filtered = workspace.transactions.filter(item =>
    (!filter || filter.toLowerCase() === item.commodity.toLowerCase())
    && `${item.name} ${item.commodity} ${item.investee_name ?? ''} ${visibleInvestorNames(item.financings)}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <>
      <div className="overview-heading">
        <div><h1>{workspace.organization.kind === 'investor' ? 'Investments' : 'Transactions'}</h1><p>Search by transaction, commodity, investor, or investee.</p></div>
        {workspace.organization.kind === 'staff' && <Link className="button" href="/transactions/new">+ New transaction</Link>}
      </div>
      <section className="panel workspace-panel">
        <div className="filter-bar">
          <label className="search-box"><Search size={18} aria-hidden="true" /><input aria-label="Search transactions" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search transactions" /></label>
          <label className="filter-box"><ListFilter size={18} aria-hidden="true" /><select aria-label="Filter by commodity" value={filter.toLowerCase()} onChange={event => setFilter(event.target.value)}>
            <option value="">All commodities</option>
            {[...terms].sort(([, a], [, b]) => a.localeCompare(b)).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
        </div>
        <p className="result-count" aria-live="polite">{filtered.length} {filtered.length === 1 ? 'result' : 'results'}</p>
        <TransactionRows transactions={filtered} />
      </section>
    </>
  );
}

export function OrganizationDirectory({
  workspace, kind, organizationId, token, onSaved,
}: { workspace: Workspace; kind: Organization['kind']; organizationId?: string; token: string; onSaved: () => void }) {
  if (workspace.organization.kind !== 'staff') return <section className="panel workspace-panel"><h1>Directory unavailable</h1><p>Only Prudent staff can access organization directories.</p></section>;
  const organizations = workspace.organizations.filter(org => org.kind === kind);
  const associated = (id: string) => workspace.transactions.filter(transaction => kind === 'investee'
    ? transaction.investee_id === id
    : transaction.financings.some(line => line.investor_id === id));
  const title = kind === 'investor' ? 'Investors' : 'Investees';
  const href = kind === 'investor' ? '/investors' : '/investees';
  const Icon = kind === 'investor' ? Users : Building2;

  if (organizationId) {
    const organization = organizations.find(org => org.id === organizationId);
    if (!organization) return <section className="panel workspace-panel"><h1>Organization unavailable</h1><Link href={href}>Back to {title.toLowerCase()}</Link></section>;
    const transactions = associated(organization.id);
    const amount = transactions.reduce((sum, transaction) => sum + transaction.financings
      .filter(line => kind === 'investee' || line.investor_id === organization.id)
      .reduce((subtotal, line) => subtotal + line.capital_deployed_kobo, 0), 0);
    return (
      <>
        <Link className="back-link" href={href}>← All {title.toLowerCase()}</Link>
        <div className="overview-heading"><div><h1>{organization.name}</h1><p>{kind === 'investor' ? 'Investor' : 'Investee'} organization</p></div></div>
        <dl className="metric-grid panel"><div><dt>Linked transactions</dt><dd>{transactions.length}</dd></div>
          <div><dt>Capital deployed</dt><dd>{currency.format(amount / 100)}</dd></div></dl>
        {(kind === 'investee' || organization.invitation) && <OrganizationProfileEditor kind={kind} key={organization.id} organization={organization} token={token} onSaved={onSaved} />}
        <section className="panel workspace-panel"><div className="panel-heading"><h2>Linked transactions</h2></div><TransactionRows transactions={transactions} /></section>
      </>
    );
  }

  return (
    <>
      <div className="overview-heading"><div><h1>{title}</h1><p>Open an organization to see its linked transactions and funding.</p></div></div>
      <OrganizationProfileEditor kind={kind} token={token} onSaved={onSaved} />
      <section className="panel workspace-panel">
        <div className="panel-heading"><h2>{organizations.length} {organizations.length === 1 ? 'organization' : 'organizations'}</h2><LayoutDashboard size={20} aria-hidden="true" /></div>
        {organizations.length ? <ul className="workspace-rows">{organizations.map(org => {
          const count = associated(org.id).length;
          return <li key={org.id}><Link href={`${href}/${org.id}`}>
            <span className="row-icon"><Icon size={17} aria-hidden="true" /></span>
            <span className="row-main"><strong>{org.name}</strong></span>
            <span className="commodity-label">{count} {count === 1 ? 'transaction' : 'transactions'}</span>
            <ArrowRight className="row-chevron" size={17} aria-hidden="true" />
          </Link></li>;
        })}</ul> : <p className="empty-state">No organizations have been added.</p>}
      </section>
    </>
  );
}
