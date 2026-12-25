create table public.principal_obligations (
    id uuid primary key,
    transaction_id uuid not null,
    investor_id uuid not null,
    amount_kobo bigint not null check (amount_kobo between 1 and 999999999999999),
    due_on date not null check (isfinite(due_on)),
    note text check (char_length(btrim(note)) between 1 and 120),
    recorded_by uuid not null references auth.users(id),
    recorded_at timestamptz not null default clock_timestamp(),
    foreign key (transaction_id, investor_id) references public.financings(transaction_id, investor_id)
);
create index principal_obligations_financing on public.principal_obligations(transaction_id, investor_id, due_on, id);
alter table public.principal_obligations enable row level security;
revoke all on public.principal_obligations from public, anon, authenticated;
grant select (id, transaction_id, investor_id, amount_kobo, due_on, note, recorded_at)
    on public.principal_obligations to authenticated;

create policy principal_obligations_read on public.principal_obligations for select to authenticated
    using ((transaction_id, investor_id) in (select f.transaction_id, f.investor_id from public.financings f));

create view public.principal_obligation_status with (security_invoker = true) as
with ordered as (
    select o.id, o.transaction_id, o.investor_id, o.amount_kobo, o.due_on, o.note, o.recorded_at,
        b.investor_name, b.repaid_kobo::numeric as repaid_kobo,
        coalesce(sum(o.amount_kobo) over (
            partition by o.transaction_id, o.investor_id order by o.due_on, o.recorded_at, o.id
            rows between unbounded preceding and 1 preceding
        ), 0) as prior_scheduled_kobo
    from public.principal_obligations o
    join public.financing_balances b using (transaction_id, investor_id)
), credited as (
    select *, least(amount_kobo, greatest(0, repaid_kobo - prior_scheduled_kobo)) as credited_kobo
    from ordered
)
select id, transaction_id, investor_id, investor_name, due_on, note, recorded_at,
       amount_kobo::text as scheduled_kobo,
       credited_kobo::text as paid_kobo,
       (amount_kobo - credited_kobo)::text as remaining_kobo,
       case
           when credited_kobo = amount_kobo then 'paid'
           when due_on < (now() at time zone 'Africa/Lagos')::date then 'overdue'
           when due_on = (now() at time zone 'Africa/Lagos')::date then 'due_today'
           when credited_kobo > 0 then 'partially_paid'
           else 'scheduled'
       end as status
from credited;

revoke all on public.principal_obligation_status from public, anon, authenticated;
grant select on public.principal_obligation_status to authenticated;

create function private.schedule_principal_obligation(
    p_id uuid, p_transaction_id uuid, p_investor_id uuid,
    p_amount_kobo bigint, p_due_on date, p_note text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    deployed bigint;
    already_scheduled numeric;
    existing public.principal_obligations%rowtype;
    normalized_note text := nullif(btrim(p_note), '');
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can schedule obligations.' using errcode = '42501';
    end if;
    if p_id is null or p_amount_kobo is null or p_amount_kobo not between 1 and 999999999999999
        or p_due_on is null or not isfinite(p_due_on) or p_due_on not between date '0001-01-01' and date '9999-12-31'
        or length(normalized_note) > 120 then
        raise exception 'Invalid obligation details.' using errcode = '22023';
    end if;

    select capital_deployed_kobo into deployed from public.financings
    where transaction_id = p_transaction_id and investor_id = p_investor_id for update;
    if not found then
        raise exception 'Funding record not found.' using errcode = 'P0002';
    end if;

    select * into existing from public.principal_obligations where id = p_id;
    if found then
        if existing.transaction_id = p_transaction_id and existing.investor_id = p_investor_id
           and existing.amount_kobo = p_amount_kobo and existing.due_on = p_due_on
           and existing.note is not distinct from normalized_note then
            return p_id;
        end if;
        raise exception 'Obligation reference has already been used for another entry.' using errcode = '23505';
    end if;

    select coalesce(sum(amount_kobo), 0) into already_scheduled from public.principal_obligations
    where transaction_id = p_transaction_id and investor_id = p_investor_id;
    if p_amount_kobo > deployed - already_scheduled then
        raise exception 'Scheduled principal exceeds deployed capital.' using errcode = '55000';
    end if;

    insert into public.principal_obligations(id, transaction_id, investor_id, amount_kobo, due_on, note, recorded_by)
    values (p_id, p_transaction_id, p_investor_id, p_amount_kobo, p_due_on, normalized_note, auth.uid());
    return p_id;
end;
$$;

create function public.schedule_principal_obligation(
    p_id uuid, p_transaction_id uuid, p_investor_id uuid,
    p_amount_kobo bigint, p_due_on date, p_note text
) returns uuid language sql security invoker set search_path = ''
as $$
    select private.schedule_principal_obligation(p_id, p_transaction_id, p_investor_id, p_amount_kobo, p_due_on, p_note);
$$;

revoke execute on function private.schedule_principal_obligation(uuid,uuid,uuid,bigint,date,text) from public, anon;
revoke execute on function public.schedule_principal_obligation(uuid,uuid,uuid,bigint,date,text) from public, anon;
grant execute on function private.schedule_principal_obligation(uuid,uuid,uuid,bigint,date,text) to authenticated;
grant execute on function public.schedule_principal_obligation(uuid,uuid,uuid,bigint,date,text) to authenticated;
