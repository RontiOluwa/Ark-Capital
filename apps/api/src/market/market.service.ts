import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { commodityKey, fetchMarketCatalog, type MarketPrice } from './world-bank-prices';

const refreshIntervalMs = 8 * 60 * 60 * 1000;
const retryIntervalMs = 5 * 60 * 1000;
const aliases = new Map([
  ['soybean', 'soybeans'], ['soya bean', 'soybeans'], ['soya beans', 'soybeans'],
  ['soy bean', 'soybeans'], ['soy beans', 'soybeans'], ['sliver', 'silver'],
  ['aluminium', 'aluminum'], ['corn', 'maize'], ['peanuts', 'groundnuts'],
]);

function isStale(month: string, now = new Date()) {
  const observed = new Date(month);
  const monthsAgo = (now.getUTCFullYear() - observed.getUTCFullYear()) * 12
    + now.getUTCMonth() - observed.getUTCMonth();
  return monthsAgo > 2;
}

@Injectable()
export class MarketService {
  private readonly logger = new Logger(MarketService.name);
  private nextAttempt = 0;
  private catalog?: MarketPrice[];
  private refreshFailed = false;
  private refreshing?: Promise<void>;
  private readonly writer = process.env.SUPABASE_MARKET_DATA_KEY
    ? createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_MARKET_DATA_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : undefined;

  async forTransaction(client: SupabaseClient, transactionId: string) {
    const { data, error } = await client.from('transactions').select('commodity')
      .eq('id', transactionId).maybeSingle();
    if (error) {
      this.logger.warn(`Market price transaction lookup failed (${error.code}).`);
      throw new ServiceUnavailableException('Unable to load market pricing.');
    }
    if (!data) throw new NotFoundException('Transaction not found.');
    const key = commodityKey(data.commodity);
    const commodity = aliases.get(key) ?? key;

    if (Date.now() >= this.nextAttempt) {
      // Share one catalog refresh across concurrent transaction requests.
      this.refreshing ??= this.refresh(client).finally(() => { this.refreshing = undefined; });
      await this.refreshing;
    }

    const exact = this.catalog?.find(price => price.commodity === commodity);
    const variants = this.catalog?.filter(price => price.series_name
      && commodityKey(price.series_name.split(',')[0]) === commodity) ?? [];
    const matches = exact ? [exact] : variants;
    if (!matches.length) {
      return { status: this.refreshFailed ? 'unavailable' as const : 'unsupported' as const };
    }
    const [primary, ...alternatives] = matches.map(price => ({
      price,
      status: isStale(price.observation_month) ? 'stale' as const : 'current' as const,
    }));
    return { ...primary, alternatives, refreshFailed: this.refreshFailed };
  }

  private async refresh(client: SupabaseClient) {
    try {
      if (!this.catalog?.length) {
        const saved = await client.from('commodity_market_prices').select('*').returns<MarketPrice[]>();
        if (saved.error) this.logger.warn(`Benchmark cache read failed (${saved.error.code}).`);
        this.catalog = saved.data ?? [];
      }
      const catalog = this.catalog.filter(price => price.series_name);
      const validThrough = catalog.length
        ? Math.max(...catalog.map(price => Date.parse(price.fetched_at))) + refreshIntervalMs : 0;
      if (validThrough > Date.now()) {
        this.nextAttempt = validThrough;
        return;
      }

      const incoming = await fetchMarketCatalog();
      const merged = new Map(this.catalog.map(price => [price.commodity, price]));
      for (const price of incoming) {
        const previous = merged.get(price.commodity);
        if (!previous || (price.observation_month > previous.observation_month
          || (price.observation_month === previous.observation_month
            && price.source_updated_on >= previous.source_updated_on))) merged.set(price.commodity, price);
      }
      this.catalog = [...merged.values()];
      this.refreshFailed = false;
      this.nextAttempt = Date.now() + refreshIntervalMs;

      if (this.writer) {
        const saved = await this.writer.rpc('save_commodity_market_catalog', { p_prices: incoming })
          .returns<MarketPrice[]>();
        if (saved.error) this.logger.warn(`Benchmark cache write failed (${saved.error.code}).`);
        if (Array.isArray(saved.data) && saved.data.length) this.catalog = saved.data;
      }
    } catch (error) {
      this.refreshFailed = true;
      this.nextAttempt = Date.now() + retryIntervalMs;
      this.logger.warn(`Benchmark refresh failed: ${error instanceof Error ? error.message : 'Unknown error.'}`);
    }
  }
}
