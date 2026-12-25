create table public.monitoring_mitigations (
    id uuid primary key,
    report_id uuid not null references public.monitoring_alerts(report_id),
    recommendation text not null check (char_length(btrim(recommendation)) between 1 and 2000),
    mitigation_action text check (char_length(btrim(mitigation_action)) between 1 and 2000),
    created_by uuid not null default auth.uid() references auth.users(id),
    created_at timestamptz not null default clock_timestamp()
);
create index monitoring_mitigations_report_created on public.monitoring_mitigations(report_id, created_at desc);

alter table public.monitoring_mitigations enable row level security;
revoke all on public.monitoring_mitigations from public, anon, authenticated;
grant select (id, report_id, recommendation, mitigation_action, created_at)
    on public.monitoring_mitigations to authenticated;
grant insert (id, report_id, recommendation, mitigation_action)
    on public.monitoring_mitigations to authenticated;

create policy monitoring_mitigation_read on public.monitoring_mitigations for select to authenticated
    using (report_id in (select report_id from public.monitoring_alerts));

create policy monitoring_mitigation_staff_insert on public.monitoring_mitigations for insert to authenticated
    with check (
        (select private.is_prudent_staff())
        and created_by = (select auth.uid())
        and report_id in (select report_id from public.monitoring_alerts)
    );
