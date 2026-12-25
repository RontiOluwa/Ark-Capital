alter table public.commodity_market_prices
    add column history jsonb not null default '[]'
    check (jsonb_typeof(history) = 'array' and jsonb_array_length(history) in (0, 12));

drop function public.save_commodity_market_price(text,numeric,date,date,text);
create function public.save_commodity_market_price(
    p_commodity text, p_price numeric, p_observation_month date,
    p_source_updated_on date, p_source_url text, p_history jsonb
) returns public.commodity_market_prices
language plpgsql set search_path = '' as $$
declare
    cached public.commodity_market_prices;
begin
    insert into public.commodity_market_prices as existing
        (commodity, price, observation_month, source_updated_on, source_url, history)
    values (p_commodity, p_price, p_observation_month, p_source_updated_on, p_source_url, p_history)
    on conflict (commodity) do update
        set price = excluded.price, observation_month = excluded.observation_month,
            source_updated_on = excluded.source_updated_on, source_url = excluded.source_url,
            history = excluded.history, fetched_at = now()
    where (excluded.observation_month, excluded.source_updated_on) >=
          (existing.observation_month, existing.source_updated_on);

    select * into cached from public.commodity_market_prices where commodity = p_commodity;
    return cached;
end;
$$;

revoke execute on function public.save_commodity_market_price(text,numeric,date,date,text,jsonb) from public, anon, authenticated;
grant execute on function public.save_commodity_market_price(text,numeric,date,date,text,jsonb) to service_role;

-- Resolve only a linked business name. The organization's profile policies still govern its other fields.
create function private.transaction_investee_name(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
    select o.name
    from public.transactions t
    join public.organizations o on o.id = t.investee_id
    where t.id = p_id and (
        (select private.is_prudent_staff())
        or private.is_transaction_investee(t.id)
        or exists (
            select 1 from public.financings f
            join public.memberships m on m.organization_id = f.investor_id
            where f.transaction_id = t.id and m.user_id = (select auth.uid())
        )
    );
$$;

create function public.investee_name(public.transactions)
returns text language sql stable set search_path = '' as $$
    select private.transaction_investee_name($1.id);
$$;

revoke execute on function public.investee_name(public.transactions), private.transaction_investee_name(uuid) from public, anon;
grant execute on function public.investee_name(public.transactions), private.transaction_investee_name(uuid) to authenticated;
