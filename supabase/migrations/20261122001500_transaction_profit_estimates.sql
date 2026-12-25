create table public.transaction_profit_assumptions (
    transaction_id uuid primary key references public.transactions(id) on delete cascade,
    expected_quantity_tonnes numeric(12,3) not null check (expected_quantity_tonnes between 0.001 and 999999999.999),
    expected_price_kobo bigint not null check (expected_price_kobo between 0 and 999999999999999),
    attributable_cost_kobo bigint not null check (attributable_cost_kobo between 0 and 999999999999999),
    updated_by uuid not null references auth.users(id),
    updated_at timestamptz not null
);
alter table public.transaction_profit_assumptions enable row level security;
revoke all on public.transaction_profit_assumptions from anon, authenticated;
grant select (transaction_id, expected_quantity_tonnes, expected_price_kobo, attributable_cost_kobo, updated_at)
on public.transaction_profit_assumptions to authenticated;
create policy profit_assumption_read on public.transaction_profit_assumptions for select to authenticated
using (transaction_id in (select id from public.transactions));

create view public.transaction_profit_estimates with (security_invoker = true) as
with estimate as (
    select transaction_id, expected_quantity_tonnes, expected_price_kobo, attributable_cost_kobo, updated_at,
        round(expected_quantity_tonnes * expected_price_kobo) as revenue
    from public.transaction_profit_assumptions
)
select transaction_id, expected_quantity_tonnes::text, expected_price_kobo::text, attributable_cost_kobo::text,
    revenue::text as projected_revenue_kobo, (revenue - attributable_cost_kobo)::text as projected_profit_kobo,
    round((revenue - attributable_cost_kobo) * 100 / nullif(revenue, 0), 2)::text as margin_pct, updated_at
from estimate;

revoke all on public.transaction_profit_estimates from anon, authenticated;
grant select on public.transaction_profit_estimates to authenticated;

create function private.save_transaction_profit_assumptions(
    p_id uuid, p_quantity numeric, p_price bigint, p_cost bigint
) returns void language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can update estimates.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.transactions where id = p_id) then
        raise exception 'Transaction not found.' using errcode = 'P0002';
    end if;
    if p_quantity <> round(p_quantity, 3) then
        raise exception 'Invalid quantity precision.' using errcode = '22023';
    end if;
    insert into public.transaction_profit_assumptions
        (transaction_id,expected_quantity_tonnes,expected_price_kobo,attributable_cost_kobo,updated_by,updated_at)
    values (p_id,p_quantity,p_price,p_cost,auth.uid(),now())
    on conflict (transaction_id) do update set
        expected_quantity_tonnes = excluded.expected_quantity_tonnes,
        expected_price_kobo = excluded.expected_price_kobo,
        attributable_cost_kobo = excluded.attributable_cost_kobo,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$$;

create function public.save_transaction_profit_assumptions(p_id uuid,p_quantity numeric,p_price bigint,p_cost bigint)
returns void language sql set search_path = '' as $$
    select private.save_transaction_profit_assumptions(p_id,p_quantity,p_price,p_cost);
$$;
revoke execute on function private.save_transaction_profit_assumptions(uuid,numeric,bigint,bigint),
    public.save_transaction_profit_assumptions(uuid,numeric,bigint,bigint) from public, anon;
grant execute on function private.save_transaction_profit_assumptions(uuid,numeric,bigint,bigint),
    public.save_transaction_profit_assumptions(uuid,numeric,bigint,bigint) to authenticated;
