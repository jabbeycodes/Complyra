-- ============================================================================
-- The operator's agency list says which agencies are customers
--
-- The Agencies page and the Platform counts treated every agency alike, so
-- the public demo and Complyrer's own agency were counted as active customers,
-- and nothing showed when an agency joined.
--
-- operator_directory() returns the list for the operator. What kind of agency
-- a row is comes from facts already stored, so nothing has to be kept in step:
--   demo      listed in private.demo_agencies (20270101180000)
--   internal  Complyrer's own agency (20260912020000)
--   customer  everyone else
--
-- Reads only. Needs private.require_operator() (20270102130000). Idempotent.
-- ============================================================================

begin;

create or replace function public.operator_directory()
returns table (
  id uuid, name text, agency_code text, state_code text, provisioned_by text,
  status text, email text, phone text, created_at timestamptz, kind text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_operator();
  return query
  select a.id, a.name, a.agency_code, a.state_code, a.provisioned_by,
    a.status, a.email, a.phone, a.created_at,
    case
      when a.id = '00000000-0000-4000-8000-000000000090' then 'internal'
      when exists (select 1 from private.demo_agencies d where d.agency_id = a.id) then 'demo'
      else 'customer'
    end
  from public.agencies a
  order by a.name, a.id;
end;
$$;
revoke all on function public.operator_directory() from public, anon;
grant execute on function public.operator_directory() to authenticated;

commit;

notify pgrst, 'reload schema';
