alter table public.commodity_market_prices
    drop constraint commodity_market_prices_commodity_check,
    drop constraint commodity_market_prices_price_check,
    add check (char_length(commodity) between 1 and 120),
    add check (price <> 'NaN'::numeric),
    add column series_name text,
    add column unit text not null default 'metric tonne',
    add column currency_unit text not null default 'USD';

create function public.save_commodity_market_catalog(p_prices jsonb)
returns setof public.commodity_market_prices
language plpgsql set search_path = '' as $$
begin
    insert into public.commodity_market_prices as existing
        (commodity, series_name, unit, currency_unit, price, observation_month, source_updated_on, source_url, history)
    select commodity, series_name, unit, currency_unit, price, observation_month, source_updated_on, source_url, history
    from jsonb_populate_recordset(null::public.commodity_market_prices, p_prices)
    on conflict (commodity) do update
    set series_name = excluded.series_name, unit = excluded.unit, currency_unit = excluded.currency_unit,
        price = excluded.price, observation_month = excluded.observation_month,
        source_updated_on = excluded.source_updated_on, source_url = excluded.source_url,
        history = excluded.history, fetched_at = now()
    where (excluded.observation_month, excluded.source_updated_on) >=
          (existing.observation_month, existing.source_updated_on);

    return query select * from public.commodity_market_prices;
end;
$$;

revoke execute on function public.save_commodity_market_catalog(jsonb) from public, anon, authenticated;
grant execute on function public.save_commodity_market_catalog(jsonb) to service_role;
