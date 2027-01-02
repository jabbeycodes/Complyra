-- ============================================================================
-- The operator can see how much each agency uses Complyrer
--
-- The activity log is readable only inside an agency, so the operator could
-- not tell an agency that works in Complyrer daily from one that signed up
-- and never came back.
--
-- operator_agency_activity(from, to) returns one number per agency: how many
-- entries its own people added to the activity log on those Central days. The
-- operator's entries and automatic ones are left out. No names, records or
-- details leave the agency. An agency with none is not listed.
--
-- Reads only. Needs private.require_operator() (20270102130000). Idempotent.
-- ============================================================================

begin;

create or replace function public.operator_agency_activity(p_from date, p_to date)
returns table (agency_id uuid, actions bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_operator();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 365 then
    raise exception 'Choose dates in order, up to 366 days.' using errcode = '22023';
  end if;
  return query
  select a.id, n.actions
  from public.agencies a
  -- One range scan per agency on audit_events_agency_created_idx.
  cross join lateral (
    select count(*) as actions
    from public.audit_events e
    join public.profiles p on p.id = e.actor_id and not p.platform_admin
    where e.agency_id = a.id
      and e.created_at >= p_from::timestamp at time zone 'America/Chicago'
      and e.created_at < (p_to + 1)::timestamp at time zone 'America/Chicago'
  ) n
  where n.actions > 0;
end;
$$;
revoke all on function public.operator_agency_activity(date, date) from public, anon;
grant execute on function public.operator_agency_activity(date, date) to authenticated;

commit;

notify pgrst, 'reload schema';
