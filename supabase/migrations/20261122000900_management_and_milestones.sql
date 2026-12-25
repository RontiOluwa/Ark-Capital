alter table public.organizations
    add column sector text check (char_length(sector) <= 120),
    add column profile_description text check (char_length(profile_description) <= 2000);

alter table public.transactions
    add column commercial_activity text check (char_length(commercial_activity) <= 2000),
    add column planned_start_on date check (isfinite(planned_start_on)),
    add column planned_end_on date check (isfinite(planned_end_on)),
    add column plan_version integer not null default 0,
    add check (planned_end_on >= planned_start_on);

create function private.save_investee_profile(p_id uuid, p_create boolean, p_name text, p_sector text, p_description text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can manage investees.' using errcode = '42501';
    end if;
    if p_name is null or char_length(btrim(p_name)) not between 1 and 120 then
        raise exception 'Enter a business name.' using errcode = '22023';
    end if;
    if p_create then
        insert into public.organizations(id, kind, name, sector, profile_description)
        values (p_id, 'investee', btrim(p_name), p_sector, p_description);
    else
        update public.organizations set name = btrim(p_name), sector = p_sector, profile_description = p_description
        where id = p_id and kind = 'investee';
        if not found then raise exception 'Investee unavailable.' using errcode = 'P0002'; end if;
    end if;
    return p_id;
end;
$$;

create function public.save_investee_profile(p_id uuid, p_create boolean, p_name text, p_sector text, p_description text)
returns uuid language sql set search_path = '' as $$
    select private.save_investee_profile(p_id, p_create, p_name, p_sector, p_description);
$$;

create function private.update_transaction_plan(p_id uuid, p_version integer, p_plan jsonb, p_milestones jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    transaction_version integer;
    milestone record;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can edit transactions.' using errcode = '42501';
    end if;
    select plan_version into transaction_version from public.transactions where id = p_id for update;
    if not found then raise exception 'Transaction unavailable.' using errcode = 'P0002'; end if;
    if transaction_version is distinct from p_version then
        raise exception 'The transaction plan changed.' using errcode = '55000';
    end if;

    if jsonb_typeof(p_milestones) is distinct from 'array' or jsonb_array_length(p_milestones) > 10
        or (select count(id) <> count(distinct id) from jsonb_to_recordset(p_milestones) as m(id uuid))
        or exists (
            select 1 from public.transaction_milestones as existing
            where existing.transaction_id = p_id
                and not exists (select 1 from jsonb_to_recordset(p_milestones) as m(id uuid) where m.id = existing.id)
        ) then
        raise exception 'Check the milestone plan.' using errcode = '22023';
    end if;

    update public.transactions set
        name = p_plan->>'name', commodity = p_plan->>'commodity',
        commercial_activity = p_plan->>'commercial_activity',
        planned_start_on = (p_plan->>'planned_start_on')::date,
        planned_end_on = (p_plan->>'planned_end_on')::date,
        procurement_target_tonnes = (p_plan->>'procurement_target_tonnes')::numeric,
        deviation_threshold_pct = (p_plan->>'deviation_threshold_pct')::numeric,
        plan_version = plan_version + 1
    where id = p_id;

    for milestone in select * from jsonb_to_recordset(p_milestones) as m(id uuid, title text, due_date date)
    loop
        if milestone.id is null then
            insert into public.transaction_milestones(transaction_id, title, due_date)
            values (p_id, milestone.title, milestone.due_date);
        else
            update public.transaction_milestones set title = milestone.title, due_date = milestone.due_date
            where id = milestone.id and transaction_id = p_id;
            if not found then raise exception 'Milestone unavailable.' using errcode = '22023'; end if;
        end if;
    end loop;
    return p_id;
end;
$$;

create function public.update_transaction_plan(p_id uuid, p_version integer, p_plan jsonb, p_milestones jsonb)
returns uuid language sql set search_path = '' as $$
    select private.update_transaction_plan(p_id, p_version, p_plan, p_milestones);
$$;

create table public.monitoring_milestone_progress (
    report_id uuid not null references public.monitoring_reports(id) on delete cascade,
    milestone_id uuid not null references public.transaction_milestones(id) on delete cascade,
    milestone_title text not null,
    due_on date not null,
    status text not null check (status in ('not_started', 'in_progress', 'completed')),
    primary key (report_id, milestone_id)
);
create index monitoring_milestone_progress_milestone_idx on public.monitoring_milestone_progress(milestone_id);
alter table public.monitoring_milestone_progress enable row level security;
revoke all on public.monitoring_milestone_progress from anon, authenticated;
grant select on public.monitoring_milestone_progress to authenticated;
create policy read_visible_milestone_updates on public.monitoring_milestone_progress for select to authenticated
    using (report_id in (select id from public.monitoring_reports));

create view public.published_milestone_progress with (security_invoker = true) as
    select distinct on (progress.milestone_id)
        report.transaction_id, progress.milestone_id, progress.status, report.revision
    from public.monitoring_milestone_progress progress
    join public.monitoring_reports report on report.id = progress.report_id and report.status = 'published'
    order by progress.milestone_id, report.revision desc;

revoke all on public.published_milestone_progress from anon, authenticated;
grant select on public.published_milestone_progress to authenticated;

create function private.save_monitoring_draft_with_milestones(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_actual_tonnes numeric, p_milestones jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
    saved_id uuid;
begin
    saved_id := private.save_monitoring_draft(p_transaction_id, p_report_id, p_observations, p_actual_tonnes);
    if p_milestones is null then return saved_id; end if;
    if jsonb_typeof(p_milestones) is distinct from 'array' or jsonb_array_length(p_milestones) > 10
        or exists (
            select 1 from jsonb_to_recordset(p_milestones) as update_row(id uuid, status text)
            where not exists (
                select 1 from public.transaction_milestones
                where id = update_row.id and transaction_id = p_transaction_id
            )
        ) then
        raise exception 'Check the milestone updates.' using errcode = '22023';
    end if;

    with selected as (
        select m.id, coalesce(previous.milestone_title, m.title) as title,
            coalesce(previous.due_on, m.due_date) as due_on, update_row.status
        from jsonb_to_recordset(p_milestones) as update_row(id uuid, status text)
        join public.transaction_milestones m on m.id = update_row.id and m.transaction_id = p_transaction_id
        left join public.monitoring_milestone_progress previous
            on previous.report_id = saved_id and previous.milestone_id = m.id
    )
    insert into public.monitoring_milestone_progress(report_id, milestone_id, milestone_title, due_on, status)
    select saved_id, id, title, due_on, status from selected
    on conflict (report_id, milestone_id) do update set status = excluded.status;

    delete from public.monitoring_milestone_progress existing
    where existing.report_id = saved_id and not exists (
        select 1 from jsonb_to_recordset(p_milestones) as update_row(id uuid) where update_row.id = existing.milestone_id
    );
    return saved_id;
end;
$$;

create function public.save_monitoring_draft_with_milestones(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_actual_tonnes numeric, p_milestones jsonb
) returns uuid language sql set search_path = '' as $$
    select private.save_monitoring_draft_with_milestones(p_transaction_id, p_report_id, p_observations, p_actual_tonnes, p_milestones);
$$;

revoke execute on function
    private.save_investee_profile(uuid,boolean,text,text,text), public.save_investee_profile(uuid,boolean,text,text,text),
    private.update_transaction_plan(uuid,integer,jsonb,jsonb), public.update_transaction_plan(uuid,integer,jsonb,jsonb),
    private.save_monitoring_draft_with_milestones(uuid,uuid,text,numeric,jsonb),
    public.save_monitoring_draft_with_milestones(uuid,uuid,text,numeric,jsonb)
from public, anon;

grant execute on function
    private.save_investee_profile(uuid,boolean,text,text,text), public.save_investee_profile(uuid,boolean,text,text,text),
    private.update_transaction_plan(uuid,integer,jsonb,jsonb), public.update_transaction_plan(uuid,integer,jsonb,jsonb),
    private.save_monitoring_draft_with_milestones(uuid,uuid,text,numeric,jsonb),
    public.save_monitoring_draft_with_milestones(uuid,uuid,text,numeric,jsonb)
to authenticated;
