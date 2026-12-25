export const worldBankMarketPage = 'https://www.worldbank.org/en/research/commodity-markets';
const monthlyWorkbook = /https:\/\/thedocs\.worldbank\.org\/en\/doc\/[\da-f]+-\d+\/related\/CMO-Historical-Data-Monthly\.xlsx/i;
const maxWorkbookBytes = 4 * 1024 * 1024;

export type MarketPrice = {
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

const units: Record<string, string> = {
  mt: 'metric tonne', kg: 'kilogram', bbl: 'barrel', mmbtu: 'million BTU',
  'troy oz': 'troy ounce', 'cubic meter': 'cubic metre', dmtu: 'dry metric tonne unit', sheet: 'sheet',
};

export function commodityKey(name: string) {
  return name.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export async function fetchMarketCatalog(): Promise<MarketPrice[]> {
  const signal = AbortSignal.timeout(10_000);
  const page = await fetch(worldBankMarketPage, { signal, redirect: 'error' });
  if (!page.ok) throw new Error('World Bank market page unavailable.');
  const sourceUrl = (await page.text()).match(monthlyWorkbook)?.[0];
  if (!sourceUrl) throw new Error('World Bank monthly workbook link missing.');

  const response = await fetch(sourceUrl, { signal, redirect: 'error' });
  if (!response.ok || Number(response.headers.get('content-length')) > maxWorkbookBytes) {
    throw new Error('World Bank monthly workbook unavailable.');
  }
  const workbook = Buffer.from(await response.arrayBuffer());
  if (workbook.length > maxWorkbookBytes || workbook.length < 2 || workbook.readUInt16BE(0) !== 0x504b) {
    throw new Error('Invalid World Bank workbook.');
  }

  const { readSheet } = await import('read-excel-file/node');
  return parseMonthlyPrices(await readSheet(workbook, 'Monthly Prices'), sourceUrl);
}

export function parseMonthlyPrices(rows: unknown[][], sourceUrl: string): MarketPrice[] {
  const observationRow = rows.findIndex(row => typeof row[0] === 'string' && /^\d{4}M\d{2}$/.test(row[0]));
  if (observationRow < 2) throw new Error('Monthly price series missing.');
  const headerRow = observationRow - 2;

  const updatedLabel = rows.slice(0, headerRow).map(row => row[0])
    .find(cell => typeof cell === 'string' && /^Updated on [A-Za-z]+ \d{1,2}, \d{4}$/.test(cell));
  const updated = new Date(typeof updatedLabel === 'string' ? updatedLabel.slice(11) + ' UTC' : NaN);
  if (!Number.isFinite(updated.getTime()) || updated.getTime() > Date.now()) {
    throw new Error('Invalid World Bank workbook update date.');
  }
  const sourceUpdatedOn = updated.toISOString().slice(0, 10);

  // The source publishes completed months, so exclude the workbook's own release month.
  const observations = rows.slice(observationRow).flatMap(row => {
    const period = typeof row[0] === 'string' ? /^(\d{4})M(0[1-9]|1[0-2])$/.exec(row[0]) : null;
    if (!period) return [];
    const month = `${period[1]}-${period[2]}-01`;
    return month.slice(0, 7) < sourceUpdatedOn.slice(0, 7) ? [{ month, row }] : [];
  }).sort((a, b) => a.month.localeCompare(b.month));

  const fetchedAt = new Date().toISOString();
  const catalog = rows[headerRow].flatMap((header, column) => {
    const rawUnit = rows[headerRow + 1][column];
    const format = typeof rawUnit === 'string' ? /^\((\$|cents)\/(.+)\)$/.exec(rawUnit.trim()) : null;
    if (typeof header !== 'string' || !format) return [];
    const seriesName = header.replace(/\s*\*+\s*$/, '').trim();
    const unit = units[format[2].toLowerCase()] ?? format[2];

    const prices = new Map<string, number>();
    for (const { month, row } of observations) {
      const price = row[column];
      if (typeof price === 'number' && Number.isFinite(price)) prices.set(month, price);
    }
    const latestMonth = [...prices.keys()].at(-1);
    if (!latestMonth) return [];
    // Gaps stay null so the chart does not present invented prices.
    const history = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(latestMonth);
      date.setUTCMonth(date.getUTCMonth() - 11 + index);
      const month = date.toISOString().slice(0, 10);
      return { observation_month: month, price: prices.get(month) ?? null };
    });
    return [{
      commodity: commodityKey(seriesName),
      series_name: seriesName,
      unit,
      currency_unit: format[1] === 'cents' ? 'US cents' : 'USD',
      price: prices.get(latestMonth)!,
      observation_month: latestMonth,
      history,
      source_updated_on: sourceUpdatedOn,
      source_url: sourceUrl,
      fetched_at: fetchedAt,
    }];
  });
  if (!catalog.length) throw new Error('No commodity price observations found.');
  return catalog;
}
