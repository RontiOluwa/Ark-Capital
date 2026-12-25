alter table public.monitoring_reports
    add column additional_tonnes numeric(12,3)
        check (additional_tonnes >= 0 and additional_tonnes <= actual_tonnes);

-- Older callers still submit a cumulative total. Clear any incremental entry when they edit a draft.
create function private.reset_additional_procurement()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.additional_tonnes := null;
    return new;
end;
$$;

create trigger reset_additional_procurement
before update of actual_tonnes on public.monitoring_reports
for each row execute function private.reset_additional_procurement();

create function private.save_monitoring_procurement_draft(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_tonnes numeric,
    p_is_additional boolean, p_milestones jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
    previous_total numeric;
    cumulative_total numeric := p_tonnes;
    saved_id uuid;
begin
    if not private.is_prudent_staff() then
        raise exception 'Only Prudent staff can write monitoring reports.' using errcode = '42501';
    end if;

    if p_is_additional then
        -- Use the same transaction lock as publication so the baseline cannot change during this save.
        perform 1 from public.transactions where id = p_transaction_id for update;
        if not found then raise exception 'Transaction unavailable.' using errcode = 'P0002'; end if;
        select actual_tonnes into previous_total
        from public.monitoring_reports where transaction_id = p_transaction_id and status = 'published'
        order by revision desc limit 1;
        if not found then raise exception 'Publish an initial total first.' using errcode = '22003'; end if;
        if p_tonnes is null or p_tonnes < 0 or p_tonnes <> round(p_tonnes, 3)
            or not (previous_total + p_tonnes between 0 and 999999999.999) then
            raise exception 'Invalid cumulative quantity.' using errcode = '22003';
        end if;
        cumulative_total := previous_total + p_tonnes;
    end if;

    saved_id := private.save_monitoring_draft_with_milestones(
        p_transaction_id, p_report_id, p_observations, cumulative_total, p_milestones
    );

    if p_is_additional then
        update public.monitoring_reports set additional_tonnes = p_tonnes where id = saved_id;
    end if;
    return saved_id;
end;
$$;

create function public.save_monitoring_procurement_draft(
    p_transaction_id uuid, p_report_id uuid, p_observations text, p_tonnes numeric,
    p_is_additional boolean, p_milestones jsonb
) returns uuid language sql set search_path = '' as $$
    select private.save_monitoring_procurement_draft(
        p_transaction_id, p_report_id, p_observations, p_tonnes, p_is_additional, p_milestones
    );
$$;

revoke execute on function private.reset_additional_procurement(),
    private.save_monitoring_procurement_draft(uuid,uuid,text,numeric,boolean,jsonb),
    public.save_monitoring_procurement_draft(uuid,uuid,text,numeric,boolean,jsonb) from public, anon;
grant execute on function private.save_monitoring_procurement_draft(uuid,uuid,text,numeric,boolean,jsonb),
    public.save_monitoring_procurement_draft(uuid,uuid,text,numeric,boolean,jsonb) to authenticated;

create or replace function private.report_email_payload(p_report_id uuid)
returns jsonb language sql stable set search_path = '' as $$
    select jsonb_strip_nulls(jsonb_build_object(
        'transaction_name', t.name, 'commodity', t.commodity, 'investee', o.name,
        'revision', r.revision, 'actual_tonnes', r.actual_tonnes::text,
        'additional_tonnes', r.additional_tonnes::text, 'target_tonnes', r.target_tonnes::text, 'threshold_pct', r.threshold_pct::text,
        'shortfall_pct', round((r.target_tonnes - r.actual_tonnes) * 100 /
            nullif(r.target_tonnes, 0), 2)::text,
        'alert_pct', a.shortfall_pct::text, 'observations', r.observations
    ))
    from public.monitoring_reports r join public.transactions t on t.id = r.transaction_id
    join public.organizations o on o.id = t.investee_id
    left join public.monitoring_alerts a on a.report_id = r.id
    where r.id = p_report_id;
$$;
