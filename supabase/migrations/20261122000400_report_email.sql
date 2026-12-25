create table private.report_email_outbox (
    id uuid primary key default gen_random_uuid(),
    report_id uuid not null references public.monitoring_reports(id),
    recipient_email text not null,
    created_at timestamptz not null default now(),
    available_at timestamptz not null default now(),
    attempts integer not null default 0,
    claim_token uuid,
    lease_until timestamptz,
    sent_at timestamptz,
    unique (report_id, recipient_email)
);

create index report_email_ready on private.report_email_outbox(available_at, created_at)
    where sent_at is null;
revoke all on private.report_email_outbox from public, anon, authenticated;

create function private.queue_published_report_email() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    insert into private.report_email_outbox(report_id, recipient_email)
    select new.id, lower(btrim(users.email))
    from auth.users
    join public.memberships m on m.user_id = users.id
    join (
        select t.investee_id as organization_id from public.transactions t where t.id = new.transaction_id
        union
        select f.investor_id from public.financings f where f.transaction_id = new.transaction_id
    ) parties on parties.organization_id = m.organization_id
    where users.email_confirmed_at is not null and nullif(btrim(users.email), '') is not null
    on conflict (report_id, recipient_email) do nothing;
    return new;
end;
$$;
revoke execute on function private.queue_published_report_email() from public, anon, authenticated;

create trigger queue_monitoring_report_email
after update of status on public.monitoring_reports
for each row when (old.status is distinct from new.status and new.status = 'published')
execute function private.queue_published_report_email();

grant usage on schema private to service_role;

create function private.claim_report_email()
returns table(id uuid, claim_token uuid, recipient_email text, transaction_id uuid)
language sql security definer set search_path = ''
as $$
    with ready as (
        select q.id from private.report_email_outbox q
        where q.sent_at is null and q.available_at <= now()
          and (q.lease_until is null or q.lease_until < now())
        order by q.available_at, q.created_at, q.id
        limit 5 for update skip locked
    ),
    claimed as (
        update private.report_email_outbox q
        set claim_token = gen_random_uuid(), lease_until = now() + interval '5 minutes',
            attempts = q.attempts + 1
        from ready where q.id = ready.id
        returning q.id, q.claim_token, q.recipient_email, q.report_id
    )
    select c.id, c.claim_token, c.recipient_email, r.transaction_id
    from claimed c join public.monitoring_reports r on r.id = c.report_id;
$$;

create function private.complete_report_email(p_id uuid, p_claim_token uuid, p_delivered boolean) returns boolean
language sql security definer set search_path = ''
as $$
    with completed as (
        update private.report_email_outbox q
        set sent_at = case when p_delivered then now() else null end,
            available_at = case when p_delivered then q.available_at else
                now() + make_interval(secs => least(3600, 30 * power(2, least(q.attempts - 1, 7)))) end,
            claim_token = null,
            lease_until = null
        where q.id = p_id and q.claim_token = p_claim_token and q.sent_at is null
        returning q.id
    )
    select exists (select 1 from completed);
$$;

create function public.claim_report_email()
returns table(id uuid, claim_token uuid, recipient_email text, transaction_id uuid)
language sql security invoker set search_path = ''
as $$ select * from private.claim_report_email(); $$;

create function public.complete_report_email(p_id uuid, p_claim_token uuid, p_delivered boolean)
returns boolean language sql security invoker set search_path = ''
as $$ select private.complete_report_email(p_id, p_claim_token, p_delivered); $$;

revoke execute on function private.claim_report_email() from public, anon, authenticated;
revoke execute on function public.claim_report_email() from public, anon, authenticated;
revoke execute on function private.complete_report_email(uuid,uuid,boolean) from public, anon, authenticated;
revoke execute on function public.complete_report_email(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function private.claim_report_email() to service_role;
grant execute on function public.claim_report_email() to service_role;
grant execute on function private.complete_report_email(uuid,uuid,boolean) to service_role;
grant execute on function public.complete_report_email(uuid,uuid,boolean) to service_role;
