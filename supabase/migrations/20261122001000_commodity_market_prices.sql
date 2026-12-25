create table public.commodity_market_prices (
    commodity text primary key check (commodity = 'soybeans'),
    price numeric(14,4) not null check (price > 0 and price <> 'NaN'::numeric),
    observation_month date not null check (isfinite(observation_month) and extract(day from observation_month) = 1),
    source_updated_on date not null check (isfinite(source_updated_on)),
    source_url text not null,
    fetched_at timestamptz not null default now()
);

alter table public.commodity_market_prices enable row level security;
revoke all on public.commodity_market_prices from public, anon, authenticated;
grant select on public.commodity_market_prices to authenticated, service_role;
grant insert, update on public.commodity_market_prices to service_role;

create policy read_public_benchmarks on public.commodity_market_prices
for select to authenticated using (true);

create function public.save_commodity_market_price(
    p_commodity text, p_price numeric, p_observation_month date, p_source_updated_on date, p_source_url text
) returns public.commodity_market_prices
language plpgsql set search_path = '' as $$
declare
    cached public.commodity_market_prices;
begin
    insert into public.commodity_market_prices as existing
        (commodity, price, observation_month, source_updated_on, source_url)
    values (p_commodity, p_price, p_observation_month, p_source_updated_on, p_source_url)
    on conflict (commodity) do update
        set price = excluded.price, observation_month = excluded.observation_month,
            source_updated_on = excluded.source_updated_on, source_url = excluded.source_url, fetched_at = now()
    where (excluded.observation_month, excluded.source_updated_on) >=
          (existing.observation_month, existing.source_updated_on);

    select * into cached from public.commodity_market_prices where commodity = p_commodity;
    return cached;
end;
$$;

revoke execute on function public.save_commodity_market_price(text,numeric,date,date,text) from public, anon, authenticated;
grant execute on function public.save_commodity_market_price(text,numeric,date,date,text) to service_role;
