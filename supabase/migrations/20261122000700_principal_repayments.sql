create table public.principal_repayments (
    id uuid primary key,
    transaction_id uuid not null,
    investor_id uuid not null,
    amount_kobo bigint not null check (amount_kobo between 1 and 999999999999999),
    paid_on date not null check (isfinite(paid_on)),
    reference text check (char_length(btrim(reference)) between 1 and 120),
    recorded_by uuid not null references auth.users(id),
    recorded_at timestamptz not null default clock_timestamp(),
    foreign key (transaction_id, investor_id) references public.financings(transaction_id, investor_id)
);
create index principal_repayments_financing on public.principal_repayments(transaction_id, investor_id, paid_on desc);
alter table public.principal_repayments enable row level security;
revoke all on public.principal_repayments from public, anon, authenticated;
grant select (id, transaction_id, investor_id, amount_kobo, paid_on, reference, recorded_at)
on public.principal_repayments to authenticated;
grant select, insert on public.principal_repayments to service_role;

create function private.is_transaction_investee(p_transaction_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.transactions t
        join public.memberships m on m.organization_id = t.investee_id
        where t.id = p_transaction_id and m.user_id = (select auth.uid())
    );
$$;
create function private.is_linked_investor_for_investee(p_investor_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.financings f
        join public.transactions t on t.id = f.transaction_id
        join public.memberships m on m.organization_id = t.investee_id
        where f.investor_id = p_investor_id and m.user_id = (select auth.uid())
    );
$$;
revoke execute on function private.is_transaction_investee(uuid), private.is_linked_investor_for_investee(uuid) from public, anon;
grant execute on function private.is_transaction_investee(uuid), private.is_linked_investor_for_investee(uuid) to authenticated;

create policy investee_read_own_financings on public.financings for select to authenticated
    using (private.is_transaction_investee(transaction_id));
create policy investee_read_linked_investors on public.organizations for select to authenticated
    using (kind = 'investor' and private.is_linked_investor_for_investee(id));
create policy principal_repayments_read on public.principal_repayments for select to authenticated
    using ((transaction_id, investor_id) in (select f.transaction_id, f.investor_id from public.financings f));

create view public.financing_balances with (security_invoker = true) as
select f.transaction_id, t.investee_id, f.investor_id, o.name as investor_name,
       f.capital_deployed_kobo::text as deployed_kobo,
       coalesce(sum(r.amount_kobo), 0)::text as repaid_kobo,
       (f.capital_deployed_kobo - coalesce(sum(r.amount_kobo), 0))::text as outstanding_kobo
from public.financings f
join public.transactions t on t.id = f.transaction_id
join public.organizations o on o.id = f.investor_id
left join public.principal_repayments r
    on r.transaction_id = f.transaction_id and r.investor_id = f.investor_id
group by f.transaction_id, t.investee_id, f.investor_id, o.name, f.capital_deployed_kobo;

revoke all on public.financing_balances from public, anon, authenticated;
grant select on public.financing_balances to authenticated;

create function private.record_principal_repayment(
    p_id uuid, p_transaction_id uuid, p_investor_id uuid,
    p_amount_kobo bigint, p_paid_on date, p_reference text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    deployed bigint;
    already_repaid numeric;
    existing public.principal_repayments%rowtype;
    normalized_reference text := nullif(btrim(p_reference), '');
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can record repayments.' using errcode = '42501';
    end if;
    if p_id is null or p_amount_kobo is null or p_amount_kobo not between 1 and 999999999999999
        or p_paid_on is null or not isfinite(p_paid_on) or p_paid_on > (now() at time zone 'Africa/Lagos')::date
        or length(normalized_reference) > 120 then
        raise exception 'Invalid repayment details.' using errcode = '22023';
    end if;

    select capital_deployed_kobo into deployed from public.financings
    where transaction_id = p_transaction_id and investor_id = p_investor_id for update;
    if not found then
        raise exception 'Funding record not found.' using errcode = 'P0002';
    end if;

    select * into existing from public.principal_repayments where id = p_id;
    if found then
        if existing.transaction_id = p_transaction_id and existing.investor_id = p_investor_id
           and existing.amount_kobo = p_amount_kobo and existing.paid_on = p_paid_on
           and existing.reference is not distinct from normalized_reference then
            return p_id;
        end if;
        raise exception 'Repayment reference has already been used for another entry.' using errcode = '23505';
    end if;

    select coalesce(sum(amount_kobo), 0) into already_repaid from public.principal_repayments
    where transaction_id = p_transaction_id and investor_id = p_investor_id;
    if p_amount_kobo > deployed - already_repaid then
        raise exception 'The payment exceeds outstanding principal.' using errcode = '55000';
    end if;

    insert into public.principal_repayments(id, transaction_id, investor_id, amount_kobo, paid_on, reference, recorded_by)
    values (p_id, p_transaction_id, p_investor_id, p_amount_kobo, p_paid_on, normalized_reference, auth.uid());
    return p_id;
end;
$$;

create function public.record_principal_repayment(
    p_id uuid, p_transaction_id uuid, p_investor_id uuid,
    p_amount_kobo bigint, p_paid_on date, p_reference text
) returns uuid language sql security invoker set search_path = ''
as $$
    select private.record_principal_repayment(p_id, p_transaction_id, p_investor_id, p_amount_kobo, p_paid_on, p_reference);
$$;

revoke execute on function private.record_principal_repayment(uuid,uuid,uuid,bigint,date,text) from public, anon;
revoke execute on function public.record_principal_repayment(uuid,uuid,uuid,bigint,date,text) from public, anon;
grant execute on function private.record_principal_repayment(uuid,uuid,uuid,bigint,date,text) to authenticated;
grant execute on function public.record_principal_repayment(uuid,uuid,uuid,bigint,date,text) to authenticated;
