-- T746 (design audit P0, 2026-12-23): route and directions at the dose.
--
-- The MAR reads public.medications. Dose reaches it as `strength`, but the
-- route and the directions lived only on public.medication_orders, which a
-- DSP cannot read. So the people who pass medications could not see either.
--
-- Same shape as the D61 script link: two columns on public.medications, kept
-- in step with the source order by an AFTER trigger. No new read access to
-- medication_orders: the prescriber, reason and allergy-override fields stay
-- where they are. Existing medications_select (caseload) governs the read.
--
--   * route      = medication_orders.route
--   * directions = medication_orders.schedule (the schedule as written)
--   * null       = no active order supplied it; the MAR says "not on file".
--
-- Only an RN can change either column (they say how a medication is given),
-- so the D61 column guard now covers them.
-- Idempotent: if-not-exists / or-replace / drop-if-exists throughout.

begin;

alter table public.medications
  add column if not exists route text,
  add column if not exists directions text;

create or replace function private.medication_orders_sync_directions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'active' and new.medication_id is not null then
    -- A medication re-fed by a newer order keeps the newer order's words.
    update public.medications m
    set route = nullif(btrim(new.route), ''),
        directions = nullif(btrim(new.schedule), '')
    where m.id = new.medication_id
      and m.agency_id = new.agency_id
      and (m.source_order_id is null or m.source_order_id = new.id)
      and (m.route, m.directions) is distinct from
          (nullif(btrim(new.route), ''), nullif(btrim(new.schedule), ''));
  end if;
  return null;
end;
$$;
revoke all on function private.medication_orders_sync_directions() from public;

drop trigger if exists medication_orders_sync_directions on public.medication_orders;
create trigger medication_orders_sync_directions
after insert or update on public.medication_orders
for each row execute function private.medication_orders_sync_directions();

-- Medications already on the MAR: copy from the active order that feeds them.
update public.medications m
set route = o.route, directions = o.directions
from (
  select distinct on (mo.medication_id)
    mo.medication_id, mo.agency_id,
    nullif(btrim(mo.route), '') as route,
    nullif(btrim(mo.schedule), '') as directions
  from public.medication_orders mo
  join public.medications fed
    on fed.id = mo.medication_id and fed.agency_id = mo.agency_id
  where mo.status = 'active'
    and (fed.source_order_id is null or fed.source_order_id = mo.id)
  order by mo.medication_id, mo.activated_at desc nulls last, mo.id
) o
where m.id = o.medication_id
  and m.agency_id = o.agency_id
  and (m.route, m.directions) is distinct from (o.route, o.directions);

create or replace function private.medications_d61_column_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if (new.name, new.strength, new.kind, new.source_order_id, new.prescription_file_id, new.route, new.directions)
     is distinct from
     (old.name, old.strength, old.kind, old.source_order_id, old.prescription_file_id, old.route, old.directions)
     and not (select private.holds_rn_role(new.agency_id)) then
    raise exception 'Only an RN can change what a medication is (name, strength, kind, route, directions, its order or its script).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

commit;
