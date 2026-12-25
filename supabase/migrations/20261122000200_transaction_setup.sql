create schema if not exists private;
grant usage on schema private to authenticated;

create function private.is_prudent_staff() returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.memberships m
        join public.organizations o on o.id = m.organization_id
        where m.user_id = (select auth.uid()) and o.kind = 'staff'
    );
$$;
revoke execute on function private.is_prudent_staff() from public, anon;
grant execute on function private.is_prudent_staff() to authenticated;

create policy read_setup_organizations on public.organizations for select to authenticated
    using (kind in ('investor', 'investee') and (select private.is_prudent_staff()));
create policy staff_read_financings on public.financings for select to authenticated
    using ((select private.is_prudent_staff()));

alter table public.transactions
    add column procurement_target_tonnes numeric(12,3) check (procurement_target_tonnes > 0),
    add column deviation_threshold_pct numeric(5,2) check (deviation_threshold_pct > 0 and deviation_threshold_pct <= 100);

alter table public.transactions
    add constraint transaction_setup_name check (char_length(btrim(name)) between 1 and 120),
    add constraint transaction_setup_commodity check (char_length(btrim(commodity)) between 1 and 80);

create table public.transaction_milestones (
    id uuid primary key default gen_random_uuid(),
    transaction_id uuid not null references public.transactions(id) on delete cascade,
    title text not null check (char_length(btrim(title)) between 1 and 120),
    due_date date not null check (isfinite(due_date))
);
create index transaction_milestones_transaction_id on public.transaction_milestones(transaction_id);
alter table public.transaction_milestones enable row level security;
revoke all on public.transaction_milestones from anon, authenticated;
grant select on public.transaction_milestones to authenticated;
create policy read_authorized_milestones on public.transaction_milestones for select to authenticated
    using (transaction_id in (select id from public.transactions));

-- Transaction setup is the only authenticated write path for these records.
create function private.create_transaction_setup(
    p_id uuid, p_name text, p_commodity text, p_investee_id uuid, p_investor_id uuid,
    p_capital_kobo bigint, p_target_tonnes numeric, p_threshold_pct numeric, p_milestones jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can create transactions.' using errcode = '42501';
    end if;

    if p_target_tonnes is null or not (p_target_tonnes between 0.001 and 999999999.999)
        or p_target_tonnes <> round(p_target_tonnes, 3)
        or p_threshold_pct is null or not (p_threshold_pct between 0.01 and 100)
        or p_threshold_pct <> round(p_threshold_pct, 2)
        or p_capital_kobo is null or not (p_capital_kobo between 1 and 999999999999999)
        or jsonb_typeof(p_milestones) is distinct from 'array' then
        raise exception 'Invalid transaction setup.' using errcode = '22023';
    end if;

    if jsonb_array_length(p_milestones) not between 1 and 10 then
        raise exception 'Provide between one and ten milestones.' using errcode = '22023';
    end if;

    insert into public.transactions (id, name, commodity, investee_id, procurement_target_tonnes, deviation_threshold_pct)
    values (p_id, btrim(p_name), btrim(p_commodity), p_investee_id, p_target_tonnes, p_threshold_pct);

    insert into public.financings (transaction_id, investor_id, capital_deployed_kobo)
    values (p_id, p_investor_id, p_capital_kobo);

    insert into public.transaction_milestones (transaction_id, title, due_date)
    select p_id, btrim(m.title), m.due_date
    from jsonb_to_recordset(p_milestones) as m(title text, due_date date);

    return p_id;
end;
$$;

create function public.create_transaction_setup(
    p_id uuid, p_name text, p_commodity text, p_investee_id uuid, p_investor_id uuid,
    p_capital_kobo bigint, p_target_tonnes numeric, p_threshold_pct numeric, p_milestones jsonb
) returns uuid
language sql security invoker set search_path = ''
as $$
    select private.create_transaction_setup(p_id, p_name, p_commodity, p_investee_id,
        p_investor_id, p_capital_kobo, p_target_tonnes, p_threshold_pct, p_milestones);
$$;

revoke execute on function private.create_transaction_setup(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb) from public, anon;
revoke execute on function public.create_transaction_setup(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb) from public, anon;
grant execute on function private.create_transaction_setup(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb) to authenticated;
grant execute on function public.create_transaction_setup(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb) to authenticated;
