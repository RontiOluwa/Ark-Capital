'use client';

import { ExternalLink, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { transactionApi } from './transaction-api';

type Benchmark = {
  status: 'current' | 'stale';
  price: {
    commodity: string;
    series_name: string | null;
    unit: string;
    currency_unit: string;
    price: number;
    observation_month: string;
    source_updated_on: string;
    source_url: string;
    fetched_at: string;
    history: { observation_month: string; price: number | null }[];
  };
};
type MarketPrice = (Benchmark & { alternatives: Benchmark[]; refreshFailed: boolean }) | { status: 'unsupported' | 'unavailable' };

const month = new Intl.DateTimeFormat('en-NG', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('en-NG', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const decimalPrice = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 4 });
const day = new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeZone: 'UTC' });
const timestamp = new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const usd = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'USD', currencyDisplay: 'code', maximumFractionDigits: 4 });

function formatPrice(price: number, currency: string) {
  return currency === 'US cents' ? `${decimalPrice.format(price)} US cents` : usd.format(price);
}

function MonthlyPriceChart({ quote, name }: { quote: Benchmark['price']; name: string }) {
  const { history, unit, currency_unit: currency } = quote;
  if (!history.length) return <p className="hint">Monthly price history is temporarily unavailable.</p>;
  return (
    <div className="market-history">
      <figure aria-labelledby="market-chart-title">
        <figcaption id="market-chart-title"><strong>{name} monthly prices</strong><span>{currency} per {unit} · 12 monthly periods</span></figcaption>
        <ResponsiveContainer width="100%" height={230} minWidth={0}>
          <LineChart data={history} margin={{ top: 12, left: 0, right: 16, bottom: 6 }}>
            <CartesianGrid vertical={false} stroke="#dce3f2" strokeDasharray="4 4" />
            <XAxis dataKey="observation_month" minTickGap={22} tickLine={false}
              tick={{ fill: '#52617b', fontSize: 11 }}
              tickFormatter={value => shortMonth.format(new Date(value))} />
            <YAxis width={48} tickLine={false} axisLine={false} domain={['auto', 'auto']}
              tick={{ fill: '#52617b', fontSize: 11 }} tickFormatter={value => decimalPrice.format(value)} />
            <Tooltip labelFormatter={value => month.format(new Date(String(value)))}
              formatter={value => [formatPrice(Number(value), currency), `Price per ${unit}`]} />
            <Line dataKey="price" name={name} type="linear" stroke="#4c57e8" strokeWidth={2.5}
              dot={{ r: 2.5, fill: '#4c57e8', strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </figure>
      <details>
        <summary>View monthly values</summary>
        <table>
          <thead><tr><th scope="col">Month</th><th scope="col">Price per {unit}</th></tr></thead>
          <tbody>{history.map(point => (
            <tr key={point.observation_month}>
              <th scope="row">{month.format(new Date(point.observation_month))}</th>
              <td>{point.price == null ? 'Unavailable' : formatPrice(point.price, currency)}</td>
            </tr>
          ))}</tbody>
        </table>
      </details>
    </div>
  );
}

export function MarketPricePanel({ transactionId, commodity, token }: {
  transactionId: string; commodity: string; token: string;
}) {
  const [result, setResult] = useState<MarketPrice>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const benchmarks = result && 'price' in result ? [result, ...(result.alternatives ?? [])] : [];
  const benchmark = benchmarks.find(item => item.price.commodity === selected) ?? benchmarks[0];

  useEffect(() => {
    const controller = new AbortController();
    const path = `/transactions/${encodeURIComponent(transactionId)}/market-price`;
    void transactionApi(path, token, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Market price unavailable.');
        const benchmark: MarketPrice = await response.json();
        if (!controller.signal.aborted) setResult(benchmark);
      })
      .catch(() => { if (!controller.signal.aborted) setResult({ status: 'unavailable' }); });
    return () => controller.abort();
  }, [transactionId, token, attempt]);

  return (
    <section className="panel workspace-panel market-panel" aria-labelledby="market-price-heading">
      <div className="panel-heading">
        <div><h2 id="market-price-heading">Commodity market price</h2><p>{commodity}</p></div>
        <TrendingUp size={21} aria-hidden="true" />
      </div>
      {!result && <p role="status">Loading market price…</p>}
      {result?.status === 'unsupported' && <p className="empty-state">No market benchmark is available for {commodity}.</p>}
      {result?.status === 'unavailable' && <div className="market-unavailable">
        <p role="status">The market price is temporarily unavailable.</p>
        <button type="button" className="secondary" onClick={() => {
          setResult(undefined); setAttempt(value => value + 1);
        }}>Try again</button>
      </div>}
      {benchmark && result && 'price' in result && <>
        {benchmarks.length > 1 && <label className="market-series">Benchmark series
          <select value={benchmark.price.commodity} onChange={event => setSelected(event.target.value)}>
            {benchmarks.map(item => <option key={item.price.commodity} value={item.price.commodity}>{item.price.series_name}</option>)}
          </select>
        </label>}
        <div className="market-quote">
          <div><strong>{formatPrice(benchmark.price.price, benchmark.price.currency_unit)}</strong><span> per {benchmark.price.unit}</span></div>
          {benchmark.status === 'stale' && <span className="report-badge draft">Outdated price</span>}
        </div>
        {benchmark.status === 'stale' && <p className="notice" role="status">This observation is more than two calendar months behind. Check the source for newer data.</p>}
        {result.refreshFailed && <p className="hint" role="status">The latest refresh failed. Showing the last available benchmark.</p>}
        <MonthlyPriceChart key={benchmark.price.commodity} quote={benchmark.price} name={benchmark.price.series_name ?? commodity} />
        <dl className="market-dates">
          <div><dt>Observation month</dt><dd>{month.format(new Date(benchmark.price.observation_month))}</dd></div>
          <div><dt>Source updated</dt><dd>{day.format(new Date(benchmark.price.source_updated_on))}</dd></div>
          <div><dt>Retrieved</dt><dd>{timestamp.format(new Date(benchmark.price.fetched_at))} UTC</dd></div>
        </dl>
        <a className="market-source" href="https://www.worldbank.org/en/research/commodity-markets" target="_blank" rel="noreferrer">
          Source: World Bank Pink Sheet <ExternalLink size={14} aria-hidden="true" />
        </a>
      </>}
    </section>
  );
}
