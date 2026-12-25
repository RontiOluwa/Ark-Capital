-- Take the transaction lock before publishing so publication and recommendations
-- have a consistent order, even when different staff act at the same time.
create or replace function private.advance_monitoring_report(
    p_transaction_id uuid, p_report_id uuid, p_action text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    report public.monitoring_reports%rowtype;
    shortfall numeric;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can verify or publish reports.' using errcode = '42501';
    end if;
    if p_action = 'publish' then
        perform 1 from public.transactions where id = p_transaction_id for update;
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

create function private.guard_monitoring_recommendation() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
    report_transaction_id uuid;
    report_revision integer;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can post recommendations.' using errcode = '42501';
    end if;

    select r.transaction_id, r.revision into report_transaction_id, report_revision
    from public.monitoring_reports r
    join public.monitoring_alerts a on a.report_id = r.id
    where r.id = new.report_id and r.status = 'published';
    if not found then
        raise exception 'Recommendations require a published alert.' using errcode = '55000';
    end if;

    perform 1 from public.transactions where id = report_transaction_id for update;
    if exists (
        select 1 from public.monitoring_reports r
        where r.transaction_id = report_transaction_id and r.status = 'published' and r.revision > report_revision
    ) then
        raise exception 'Recommendations are closed on superseded alerts.' using errcode = '55000';
    end if;

    return new;
end;
$$;
revoke execute on function private.guard_monitoring_recommendation() from public, anon, authenticated;

create trigger require_current_monitoring_alert
before insert on public.monitoring_mitigations
for each row execute function private.guard_monitoring_recommendation();
