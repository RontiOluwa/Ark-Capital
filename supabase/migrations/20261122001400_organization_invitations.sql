create table public.organization_invitations (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    email text not null unique check (email = lower(btrim(email)) and char_length(email) between 3 and 254),
    token_digest text not null unique check (token_digest ~ '^[a-f0-9]{64}$'),
    expires_at timestamptz not null,
    sent_at timestamptz,
    accepted_at timestamptz,
    claim_id uuid,
    claimed_until timestamptz
);
alter table public.organization_invitations enable row level security;
revoke all on public.organization_invitations from anon, authenticated;
grant select (organization_id,email,expires_at,sent_at,accepted_at) on public.organization_invitations to authenticated;
grant select, insert, update on public.organization_invitations to service_role;
create policy invitation_staff_read on public.organization_invitations for select to authenticated
using ((select private.is_prudent_staff()));

-- Reserve the email and create its organization atomically. Retries preserve the original recipient.
create function private.prepare_organization_invite(
    p_id uuid, p_kind text, p_name text, p_sector text, p_description text, p_email text, p_digest text
) returns text language plpgsql security definer set search_path = '' as $$
declare
    existing public.organization_invitations;
begin
    select * into existing from public.organization_invitations where organization_id = p_id for update;
    if found then
        if existing.email <> p_email or existing.accepted_at is not null or existing.claimed_until > now() then
            raise exception 'Invitation cannot be replaced.' using errcode = '55000';
        end if;
        update public.organization_invitations
        set token_digest = p_digest, expires_at = now() + interval '48 hours', sent_at = null
        where organization_id = p_id;
        return existing.email;
    end if;
    if p_kind not in ('investor', 'investee') or p_name is null or char_length(btrim(p_name)) not between 1 and 120 then
        raise exception 'Invalid organization.' using errcode = '22023';
    end if;
    if exists (select 1 from auth.users where lower(email) = p_email) then
        raise exception 'Email already registered.' using errcode = '23505';
    end if;
    insert into public.organizations(id, name, kind, sector, profile_description)
    values (p_id, btrim(p_name), p_kind, p_sector, p_description);
    insert into public.organization_invitations(organization_id, email, token_digest, expires_at)
    values (p_id, p_email, p_digest, now() + interval '48 hours');
    return p_email;
end;
$$;

create function public.prepare_organization_invite(
    p_id uuid, p_kind text, p_name text, p_sector text, p_description text, p_email text, p_digest text
) returns text language sql set search_path = '' as $$
    select private.prepare_organization_invite(p_id, p_kind, p_name, p_sector, p_description, p_email, p_digest);
$$;

-- Only the API can claim delivery tokens and finish account activation.
create function public.claim_organization_invite(p_digest text, p_claim uuid)
returns table(organization_id uuid, email text, auth_user_id uuid)
language sql set search_path = '' as $$
    with claimed as (
        update public.organization_invitations i
        set claim_id = p_claim, claimed_until = now() + interval '2 minutes'
        where i.token_digest = p_digest and i.accepted_at is null and i.expires_at > now()
          and (i.claimed_until is null or i.claimed_until <= now())
        returning i.organization_id, i.email
    )
    select c.organization_id, c.email, u.id
    from claimed c
    left join auth.users u on lower(u.email) = c.email
      and u.raw_app_meta_data->>'prudent_invitation_id' = c.organization_id::text;
$$;

create function public.complete_organization_invite(p_claim uuid, p_user_id uuid)
returns boolean language plpgsql set search_path = '' as $$
declare
    target public.organization_invitations;
begin
    select i.* into target from public.organization_invitations i
    join auth.users u on u.id = p_user_id and lower(u.email) = i.email
        and u.raw_app_meta_data->>'prudent_invitation_id' = i.organization_id::text
    where i.claim_id = p_claim and i.claimed_until > now() and i.accepted_at is null
    for update of i;
    if not found then return false; end if;
    insert into public.memberships(user_id, organization_id)
    values (p_user_id, target.organization_id) on conflict do nothing;
    update public.organization_invitations
    set accepted_at = now(), claim_id = null, claimed_until = null
    where organization_id = target.organization_id;
    return true;
end;
$$;

-- The service-role API uses these narrow routines to read the verified Auth identity.
alter function public.claim_organization_invite(text,uuid) security definer;
alter function public.complete_organization_invite(uuid,uuid) security definer;
revoke execute on function public.claim_organization_invite(text,uuid), public.complete_organization_invite(uuid,uuid)
from public, anon, authenticated;
grant execute on function public.claim_organization_invite(text,uuid), public.complete_organization_invite(uuid,uuid) to service_role;
revoke execute on function public.prepare_organization_invite(uuid,text,text,text,text,text,text),
    private.prepare_organization_invite(uuid,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.prepare_organization_invite(uuid,text,text,text,text,text,text),
    private.prepare_organization_invite(uuid,text,text,text,text,text,text) to service_role;
