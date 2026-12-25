create function private.create_transaction_setup_with_plan(
    p_id uuid, p_name text, p_commodity text, p_investee_id uuid, p_investor_id uuid,
    p_capital_kobo bigint, p_target_tonnes numeric, p_threshold_pct numeric, p_milestones jsonb,
    p_commercial_activity text, p_planned_start_on date, p_planned_end_on date
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    transaction_id uuid;
begin
    transaction_id := private.create_transaction_setup(
        p_id, p_name, p_commodity, p_investee_id, p_investor_id, p_capital_kobo,
        p_target_tonnes, p_threshold_pct, p_milestones
    );
    update public.transactions
    set commercial_activity = nullif(btrim(p_commercial_activity), ''),
        planned_start_on = p_planned_start_on,
        planned_end_on = p_planned_end_on
    where id = transaction_id;

    return transaction_id;
end;
$$;

create function public.create_transaction_setup_with_plan(
    p_id uuid, p_name text, p_commodity text, p_investee_id uuid, p_investor_id uuid,
    p_capital_kobo bigint, p_target_tonnes numeric, p_threshold_pct numeric, p_milestones jsonb,
    p_commercial_activity text, p_planned_start_on date, p_planned_end_on date
) returns uuid
language sql set search_path = ''
as $$
    select private.create_transaction_setup_with_plan(
        p_id, p_name, p_commodity, p_investee_id, p_investor_id, p_capital_kobo,
        p_target_tonnes, p_threshold_pct, p_milestones, p_commercial_activity, p_planned_start_on, p_planned_end_on
    );
$$;

revoke execute on function
    private.create_transaction_setup_with_plan(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb,text,date,date),
    public.create_transaction_setup_with_plan(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb,text,date,date)
from public, anon;
grant execute on function
    private.create_transaction_setup_with_plan(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb,text,date,date),
    public.create_transaction_setup_with_plan(uuid,text,text,uuid,uuid,bigint,numeric,numeric,jsonb,text,date,date)
to authenticated;
