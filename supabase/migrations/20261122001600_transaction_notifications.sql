alter table private.report_email_outbox
    alter column report_id drop not null,
    add column transaction_id uuid references public.transactions(id) on delete cascade,
    add column audience_investor_id uuid,
    add column event_kind text not null default 'report_published'
        check (event_kind in ('report_published', 'transaction_created', 'payment_scheduled', 'payment_recorded')),
    add column event_key text,
    add column payload jsonb not null default '{}';

create function private.report_email_payload(p_report_id uuid)
returns jsonb language sql stable set search_path = '' as $$
    select jsonb_strip_nulls(jsonb_build_object(
        'transaction_name', t.name, 'commodity', t.commodity, 'investee', o.name,
        'revision', r.revision, 'actual_tonnes', r.actual_tonnes::text,
        'target_tonnes', r.target_tonnes::text, 'threshold_pct', r.threshold_pct::text,
        'shortfall_pct', round((r.target_tonnes - r.actual_tonnes) * 100 /
            nullif(r.target_tonnes, 0), 2)::text,
        'alert_pct', a.shortfall_pct::text, 'observations', r.observations
    ))
    from public.monitoring_reports r join public.transactions t on t.id = r.transaction_id
    join public.organizations o on o.id = t.investee_id
    left join public.monitoring_alerts a on a.report_id = r.id
    where r.id = p_report_id;
$$;

-- Preserve existing delivery state. Fill in report details at claim time for older queued rows.
update private.report_email_outbox q
set transaction_id = r.transaction_id, event_key = r.id::text
from public.monitoring_reports r where q.report_id = r.id;

alter table private.report_email_outbox
    alter column transaction_id set not null,
    alter column event_key set not null,
    add unique (event_kind, event_key, recipient_email);

create function private.transaction_email_recipients(p_transaction_id uuid, p_investor_id uuid)
returns table(email text) language sql stable set search_path = '' as $$
    select distinct lower(btrim(u.email))
    from auth.users u
    join public.memberships m on m.user_id = u.id
    join (
        select t.investee_id as id from public.transactions t where t.id = p_transaction_id
        union
        select f.investor_id from public.financings f where f.transaction_id = p_transaction_id
            and (p_investor_id is null or f.investor_id = p_investor_id)
    ) recipients on recipients.id = m.organization_id
    where u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null;
$$;

create function private.queue_transaction_email(
    p_transaction_id uuid, p_investor_id uuid, p_kind text, p_key text, p_payload jsonb, p_report_id uuid default null
) returns void language sql set search_path = '' as $$
    insert into private.report_email_outbox
        (report_id, transaction_id, audience_investor_id, event_kind, event_key, payload, recipient_email)
    select p_report_id, p_transaction_id, p_investor_id, p_kind, p_key, p_payload, r.email
    from private.transaction_email_recipients(p_transaction_id, p_investor_id) r
    on conflict (event_kind, event_key, recipient_email) do nothing;
$$;

-- Publication can raise the alert after updating report status. Defer the email snapshot until both writes exist.
create or replace function private.queue_published_report_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    perform private.queue_transaction_email(
        new.transaction_id, null, 'report_published', new.id::text, private.report_email_payload(new.id), new.id);
    return new;
end;
$$;

drop trigger queue_monitoring_report_email on public.monitoring_reports;
create constraint trigger queue_monitoring_report_email
after update of status on public.monitoring_reports
deferrable initially deferred
for each row when (old.status is distinct from new.status and new.status = 'published')
execute function private.queue_published_report_email();

create function private.funding_email_context(p_transaction_id uuid, p_investor_id uuid)
returns jsonb language sql stable set search_path = '' as $$
    select jsonb_strip_nulls(jsonb_build_object(
        'transaction_name', t.name, 'commodity', t.commodity, 'investee', investee.name, 'investor', investor.name,
        'capital_kobo', f.capital_deployed_kobo::text
    ))
    from public.financings f
    join public.transactions t on t.id = f.transaction_id
    join public.organizations investee on investee.id = t.investee_id
    join public.organizations investor on investor.id = f.investor_id
    where f.transaction_id = p_transaction_id and f.investor_id = p_investor_id;
$$;

create function private.queue_transaction_created_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    details jsonb;
begin
    select jsonb_strip_nulls(jsonb_build_object(
        'activity', t.commercial_activity, 'start_on', t.planned_start_on, 'end_on', t.planned_end_on,
        'target_tonnes', t.procurement_target_tonnes::text, 'threshold_pct', t.deviation_threshold_pct::text,
        'milestones', (select jsonb_agg(jsonb_build_object('title', m.title, 'due_on', m.due_date) order by m.due_date, m.title)
                       from public.transaction_milestones m where m.transaction_id = t.id)
    )) into details from public.transactions t where t.id = new.transaction_id;
    perform private.queue_transaction_email(
        new.transaction_id, new.investor_id, 'transaction_created', new.transaction_id::text || ':' || new.investor_id::text,
        private.funding_email_context(new.transaction_id, new.investor_id) || details
    );
    return new;
end;
$$;

-- A new funding assignment is saved before its milestones and commercial plan in the setup RPC.
create constraint trigger queue_transaction_created_email
after insert on public.financings deferrable initially deferred
for each row execute function private.queue_transaction_created_email();

create function private.queue_principal_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    details jsonb;
    kind text;
begin
    if tg_table_name = 'principal_obligations' then
        kind := 'payment_scheduled';
        select jsonb_strip_nulls(jsonb_build_object(
            'amount_kobo', new.amount_kobo::text, 'due_on', new.due_on,
            'note', new.note, 'remaining_kobo', s.remaining_kobo
        )) into details from public.principal_obligation_status s where s.id = new.id;
    else
        kind := 'payment_recorded';
        select jsonb_strip_nulls(jsonb_build_object(
            'amount_kobo', new.amount_kobo::text, 'paid_on', new.paid_on,
            'reference', new.reference, 'repaid_kobo', b.repaid_kobo, 'outstanding_kobo', b.outstanding_kobo
        )) into details from public.financing_balances b
        where b.transaction_id = new.transaction_id and b.investor_id = new.investor_id;
    end if;
    perform private.queue_transaction_email(
        new.transaction_id, new.investor_id, kind, new.id::text,
        private.funding_email_context(new.transaction_id, new.investor_id) || details
    );
    return new;
end;
$$;

create trigger queue_payment_scheduled_email after insert on public.principal_obligations
for each row execute function private.queue_principal_email();
create trigger queue_payment_recorded_email after insert on public.principal_repayments
for each row execute function private.queue_principal_email();

create function public.claim_transaction_email()
returns table(id uuid, claim_token uuid, recipient_email text, transaction_id uuid, event_kind text, payload jsonb)
language sql security definer set search_path = '' as $$
    with ready as (
        select q.id from private.report_email_outbox q
        where q.sent_at is null and q.available_at <= now()
          and (q.lease_until is null or q.lease_until < now())
          and exists (
              select 1 from private.transaction_email_recipients(q.transaction_id, q.audience_investor_id) r
              where r.email = q.recipient_email
          )
        order by q.available_at, q.created_at, q.id
        limit 5 for update of q skip locked
    ),
    claimed as (
        update private.report_email_outbox q
        set claim_token = gen_random_uuid(), lease_until = now() + interval '5 minutes', attempts = q.attempts + 1
        from ready where q.id = ready.id
        returning q.*
    )
    select c.id, c.claim_token, c.recipient_email, c.transaction_id, c.event_kind,
        case when c.payload = '{}'::jsonb and c.report_id is not null
             then private.report_email_payload(c.report_id) else c.payload end
    from claimed c;
$$;

-- An older worker can drain report jobs without taking leases on the new event types.
create or replace function private.claim_report_email()
returns table(id uuid, claim_token uuid, recipient_email text, transaction_id uuid)
language sql security definer set search_path = '' as $$
    with ready as (
        select q.id from private.report_email_outbox q
        where q.report_id is not null and q.sent_at is null and q.available_at <= now()
          and (q.lease_until is null or q.lease_until < now())
          and exists (
              select 1 from private.transaction_email_recipients(q.transaction_id, q.audience_investor_id) r
              where r.email = q.recipient_email
          )
        order by q.available_at, q.created_at, q.id
        limit 5 for update of q skip locked
    )
    update private.report_email_outbox q
    set claim_token = gen_random_uuid(), lease_until = now() + interval '5 minutes', attempts = q.attempts + 1
    from ready where q.id = ready.id
    returning q.id, q.claim_token, q.recipient_email, q.transaction_id;
$$;

revoke execute on function public.claim_transaction_email() from public, anon, authenticated;
grant execute on function public.claim_transaction_email() to service_role;
revoke execute on function private.report_email_payload(uuid), private.transaction_email_recipients(uuid,uuid),
    private.queue_transaction_email(uuid,uuid,text,text,jsonb,uuid), private.funding_email_context(uuid,uuid),
    private.queue_transaction_created_email(), private.queue_principal_email()
from public, anon, authenticated;
