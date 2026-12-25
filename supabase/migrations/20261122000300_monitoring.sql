create table public.monitoring_reports (
    id uuid primary key default gen_random_uuid(),
    transaction_id uuid not null references public.transactions(id),
    revision integer not null check (revision > 0),
    status text not null default 'draft' check (status in ('draft', 'verified', 'published')),
    observations text not null check (char_length(btrim(observations)) between 1 and 4000),
    actual_tonnes numeric(12,3) not null check (actual_tonnes between 0 and 999999999.999),
    target_tonnes numeric(12,3),
    threshold_pct numeric(5,2),
    created_by uuid not null references auth.users(id),
    created_at timestamptz not null default now(),
    verified_at timestamptz,
    published_at timestamptz,
    unique (transaction_id, revision)
);
create unique index one_open_monitoring_revision on public.monitoring_reports(transaction_id)
    where status in ('draft', 'verified');

create table public.monitoring_audit_events (
    id uuid primary key default gen_random_uuid(),
    report_id uuid not null references public.monitoring_reports(id),
    action text not null check (action in ('created', 'amended', 'updated', 'verified', 'published')),
    actor_id uuid not null references auth.users(id),
    occurred_at timestamptz not null default clock_timestamp()
);
create index monitoring_events_report on public.monitoring_audit_events(report_id, occurred_at);

create table public.monitoring_alerts (
    report_id uuid primary key references public.monitoring_reports(id),
    shortfall_pct numeric(5,2) not null check (shortfall_pct between 0 and 100),
    created_at timestamptz not null default now()
);

alter table public.monitoring_reports enable row level security;
alter table public.monitoring_audit_events enable row level security;
alter table public.monitoring_alerts enable row level security;

revoke all on public.monitoring_reports, public.monitoring_audit_events, public.monitoring_alerts from anon, authenticated;
grant select on public.monitoring_reports, public.monitoring_audit_events, public.monitoring_alerts to authenticated;

create policy monitoring_report_read on public.monitoring_reports for select to authenticated
    using (
        (status = 'published' or (select private.is_prudent_staff()))
        and transaction_id in (select id from public.transactions)
    );
create policy monitoring_audit_staff_read on public.monitoring_audit_events for select to authenticated
    using ((select private.is_prudent_staff()));
create policy monitoring_alert_read on public.monitoring_alerts for select to authenticated
    using (report_id in (select id from public.monitoring_reports where status = 'published'));

update storage.buckets
set file_size_limit = 5242880, allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg']
where id = 'evidence';

create function private.can_attach_monitoring_evidence(p_folder text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
    if not private.is_prudent_staff() or p_folder is null
        or p_folder !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
        return false;
    end if;

    -- Serialize evidence writes with verification and publication for this revision.
    perform 1 from public.monitoring_reports where id = p_folder::uuid and status = 'draft' for update;
    return found;
end;
$$;
revoke execute on function private.can_attach_monitoring_evidence(text) from public, anon;
grant execute on function private.can_attach_monitoring_evidence(text) to authenticated;

create policy monitoring_evidence_read on storage.objects for select to authenticated
    using (
        bucket_id = 'evidence'
        and (storage.foldername(name))[1] in (select id::text from public.monitoring_reports)
    );
create policy monitoring_evidence_insert on storage.objects for insert to authenticated
    with check (
        bucket_id = 'evidence'
        and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}--[A-Za-z0-9._-]{1,100}\.(pdf|png|jpg)$'
        and private.can_attach_monitoring_evidence((storage.foldername(name))[1])
    );

create function private.save_monitoring_draft(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_actual_tonnes numeric
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    next_revision integer;
    event_name text;
    saved_id uuid;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can write monitoring reports.' using errcode = '42501';
    end if;

    if p_actual_tonnes is null or not (p_actual_tonnes between 0 and 999999999.999)
        or p_actual_tonnes <> round(p_actual_tonnes, 3) then
        raise exception 'Enter a valid actual quantity.' using errcode = '22023';
    end if;

    if p_report_id is null then
        perform 1 from public.transactions where id = p_transaction_id for update;
        if not found then raise exception 'Transaction unavailable.' using errcode = 'P0002'; end if;
        select coalesce(max(revision), 0) + 1 into next_revision
            from public.monitoring_reports where transaction_id = p_transaction_id;
        insert into public.monitoring_reports (transaction_id, revision, observations, actual_tonnes, created_by)
        values (p_transaction_id, next_revision, btrim(p_observations), p_actual_tonnes, auth.uid())
        returning id into saved_id;
        event_name := case when next_revision = 1 then 'created' else 'amended' end;
    else
        update public.monitoring_reports set observations = btrim(p_observations), actual_tonnes = p_actual_tonnes
        where id = p_report_id and transaction_id = p_transaction_id and status = 'draft'
        returning id into saved_id;
        if not found then raise exception 'The draft is no longer editable.' using errcode = '55000'; end if;
        event_name := 'updated';
    end if;

    insert into public.monitoring_audit_events(report_id, action, actor_id)
        values (saved_id, event_name, auth.uid());
    return saved_id;
end;
$$;

create function private.advance_monitoring_report(p_transaction_id uuid, p_report_id uuid, p_action text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    report public.monitoring_reports%rowtype;
    shortfall numeric;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can verify or publish reports.' using errcode = '42501';
    end if;
    select * into report from public.monitoring_reports
        where id = p_report_id and transaction_id = p_transaction_id for update;
    if not found then raise exception 'Report unavailable.' using errcode = 'P0002'; end if;

    if p_action = 'verify' then
        if report.status in ('verified', 'published') then return report.id; end if;
        update public.monitoring_reports
        set status = 'verified', verified_at = now(),
            target_tonnes = t.procurement_target_tonnes, threshold_pct = t.deviation_threshold_pct
        from public.transactions t where monitoring_reports.id = report.id and t.id = report.transaction_id;
    elsif p_action = 'publish' then
        if report.status = 'published' then return report.id; end if;
        if report.status <> 'verified' then
            raise exception 'Verify this revision before publishing it.' using errcode = '55000';
        end if;
        update public.monitoring_reports set status = 'published', published_at = now() where id = report.id;
        if report.target_tonnes > 0 and report.threshold_pct is not null and report.actual_tonnes < report.target_tonnes then
            shortfall := (report.target_tonnes - report.actual_tonnes) * 100 / report.target_tonnes;
            if shortfall >= report.threshold_pct then
                insert into public.monitoring_alerts(report_id, shortfall_pct) values (report.id, round(shortfall, 2));
            end if;
        end if;
    else
        raise exception 'Invalid monitoring action.' using errcode = '22023';
    end if;
    insert into public.monitoring_audit_events(report_id, action, actor_id)
        values (report.id, case when p_action = 'verify' then 'verified' else 'published' end, auth.uid());
    return report.id;
end;
$$;

create function public.save_monitoring_draft(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_actual_tonnes numeric
) returns uuid language sql security invoker set search_path = ''
as $$
    select private.save_monitoring_draft(p_transaction_id, p_report_id, p_observations, p_actual_tonnes);
$$;

create function public.advance_monitoring_report(p_transaction_id uuid, p_report_id uuid, p_action text)
returns uuid language sql security invoker set search_path = ''
as $$
    select private.advance_monitoring_report(p_transaction_id, p_report_id, p_action);
$$;

revoke execute on function private.save_monitoring_draft(uuid,uuid,text,numeric) from public, anon;
revoke execute on function public.save_monitoring_draft(uuid,uuid,text,numeric) from public, anon;
revoke execute on function private.advance_monitoring_report(uuid,uuid,text) from public, anon;
revoke execute on function public.advance_monitoring_report(uuid,uuid,text) from public, anon;
grant execute on function private.save_monitoring_draft(uuid,uuid,text,numeric) to authenticated;
grant execute on function public.save_monitoring_draft(uuid,uuid,text,numeric) to authenticated;
grant execute on function private.advance_monitoring_report(uuid,uuid,text) to authenticated;
grant execute on function public.advance_monitoring_report(uuid,uuid,text) to authenticated;
