create table public.organizations (
    id uuid primary key,
    name text not null,
    kind text not null check (kind in ('staff', 'investor', 'investee')),
    unique (id, kind)
);

create table public.memberships (
    user_id uuid not null references auth.users(id) on delete cascade,
    organization_id uuid not null references public.organizations(id),
    primary key (user_id, organization_id)
);

create table public.transactions (
    id uuid primary key,
    name text not null,
    commodity text not null,
    investee_id uuid not null,
    investee_kind text generated always as ('investee'::text) stored,
    foreign key (investee_id, investee_kind) references public.organizations(id, kind)
);

create table public.financings (
    transaction_id uuid not null references public.transactions(id) on delete cascade,
    investor_id uuid not null,
    investor_kind text generated always as ('investor'::text) stored,
    capital_deployed_kobo bigint not null check (capital_deployed_kobo > 0),
    primary key (transaction_id, investor_id),
    foreign key (investor_id, investor_kind) references public.organizations(id, kind)
);

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.transactions enable row level security;
alter table public.financings enable row level security;

revoke all on public.organizations, public.memberships, public.transactions, public.financings
    from anon, authenticated;
grant select on public.organizations, public.memberships, public.transactions, public.financings
    to authenticated;
grant select, insert, update on public.organizations, public.memberships, public.transactions, public.financings
    to service_role;

create policy read_own_memberships on public.memberships for select to authenticated
    using (user_id = (select auth.uid()));

create policy read_member_organizations on public.organizations for select to authenticated
    using (id in (select organization_id from public.memberships));

create policy read_own_financings on public.financings for select to authenticated
    using (investor_id in (select organization_id from public.memberships));

create policy read_authorized_transactions on public.transactions for select to authenticated
    using (
        investee_id in (select organization_id from public.memberships)
        or id in (select transaction_id from public.financings)
        or exists (select 1 from public.organizations where kind = 'staff')
    );

insert into storage.buckets (id, name, public)
values ('evidence', 'evidence', false);
