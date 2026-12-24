-- D61 (founder rule, 2026-12-18): RN-only medication orders, a required
-- prescription (script) upload before activation, and a per-medication
-- script link for caseload staff.
--
-- 1. Only an RN adds a medication order. "RN" is the nurse role
--    (memberships.role_key = 'nurse'); a member holds one role per agency, so
--    an administrator / PM / HM / DSP is an RN only if their seat IS the nurse
--    seat. This is a hard role rule, NOT a grantable permission: nothing here
--    reads private.has_permission() or the permission seed.
--      * RESTRICTIVE policies on medication_orders refuse INSERT and UPDATE
--        (new order, edit, activate, discard, discontinue, attach a script) to
--        every non-RN seat. They AND with the existing permissive policies, so
--        those are left untouched.
--      * A BEFORE INSERT/UPDATE trigger repeats the rule for writes that run
--        inside security-definer functions (which bypass RLS). The one
--        exception is a PCSP-extracted draft (source = 'pcsp', written by
--        public.accept_trackable_item for a documents.review holder): it is
--        an inert suggestion that only an RN can complete, attach a script to
--        and activate.
--      * Path B (inserting straight into public.medications, which skipped
--        the order workflow) is closed: a RESTRICTIVE insert policy needs an
--        RN and a source order. A column guard stops a non-RN seat from
--        renaming a medication, changing its strength / kind, or re-pointing
--        its order or script. Count, delivery and threshold writes by house
--        managers are unchanged.
-- 2. A script upload is required before activation. medication_orders gains
--    prescription_file_id -> chart_files (kind 'prescription', same agency
--    and Individual). The draft -> active flip is refused without one, with a
--    plain-words message. A draft may be saved without a script (PCSP drafts
--    always arrive without one); the RN can attach or replace the script on a
--    draft or an active order.
-- 3. Per-medication script link. medications.prescription_file_id is kept in
--    step with its source order by an AFTER trigger (activation, or a script
--    replaced on an active order), so the MAR / med board / phone MAR, which
--    read public.medications (DSPs included), can offer the link without
--    reading medication_orders (DSPs cannot). The file itself is read through
--    the existing chart_files_select + care_plan_docs_storage_select
--    policies, both gated on private.can_read_individual: the caseload, which
--    follows the D68 assignment on/off model. No public URL, no signed URL:
--    a link cannot outlive the reader's caseload.
-- Script rows (chart_files.kind = 'prescription') can only be inserted,
-- re-pointed or deleted by an RN, and the stored object cannot be deleted by
-- anyone else, so a house manager's chart "Remove file" cannot strip the
-- evidence behind a live order.
-- Idempotent: every object is created with if-not-exists / or-replace /
-- drop-if-exists first.

begin;

-- ── The RN test (one place) ─────────────────────────────────────────────
create or replace function private.holds_rn_role(p_agency_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select private.role_key_in(p_agency_id, '{nurse}'::text[]));
$$;
revoke all on function private.holds_rn_role(uuid) from public;
grant execute on function private.holds_rn_role(uuid) to authenticated, service_role;

-- ── Script files ────────────────────────────────────────────────────────
alter table public.chart_files drop constraint if exists chart_files_kind_check;
alter table public.chart_files
  add constraint chart_files_kind_check
  check (kind in ('renewal', 'discontinue', 'training', 'other', 'prescription'));

alter table public.medication_orders
  add column if not exists prescription_file_id uuid;
alter table public.medications
  add column if not exists prescription_file_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'medication_orders_prescription_file_fk') then
    alter table public.medication_orders
      add constraint medication_orders_prescription_file_fk
      foreign key (prescription_file_id, agency_id)
      references public.chart_files (id, agency_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'medications_prescription_file_fk') then
    alter table public.medications
      add constraint medications_prescription_file_fk
      foreign key (prescription_file_id, agency_id)
      references public.chart_files (id, agency_id);
  end if;
end $$;

create index if not exists medication_orders_prescription_file_idx
  on public.medication_orders (prescription_file_id) where prescription_file_id is not null;
create index if not exists medications_prescription_file_idx
  on public.medications (prescription_file_id) where prescription_file_id is not null;

-- ── 1. RN-only orders: RESTRICTIVE policies ─────────────────────────────
drop policy if exists medication_orders_d61_rn_insert on public.medication_orders;
create policy medication_orders_d61_rn_insert on public.medication_orders
as restrictive
for insert to authenticated
with check ((select private.holds_rn_role(agency_id)));

drop policy if exists medication_orders_d61_rn_update on public.medication_orders;
create policy medication_orders_d61_rn_update on public.medication_orders
as restrictive
for update to authenticated
using ((select private.holds_rn_role(agency_id)))
with check ((select private.holds_rn_role(agency_id)));

-- Path B: a MAR medication is only ever created by an RN activating an order.
drop policy if exists medications_d61_rn_insert on public.medications;
create policy medications_d61_rn_insert on public.medications
as restrictive
for insert to authenticated
with check (
  source_order_id is not null
  and (select private.holds_rn_role(agency_id))
);

-- Script rows: RN-only to create, re-point or delete. Other chart files keep
-- their existing rules (the clause is true for every non-prescription row).
drop policy if exists chart_files_d61_prescription_insert on public.chart_files;
create policy chart_files_d61_prescription_insert on public.chart_files
as restrictive
for insert to authenticated
with check (kind <> 'prescription' or (select private.holds_rn_role(agency_id)));

drop policy if exists chart_files_d61_prescription_update on public.chart_files;
create policy chart_files_d61_prescription_update on public.chart_files
as restrictive
for update to authenticated
using (kind <> 'prescription' or (select private.holds_rn_role(agency_id)))
with check (kind <> 'prescription' or (select private.holds_rn_role(agency_id)));

drop policy if exists chart_files_d61_prescription_delete on public.chart_files;
create policy chart_files_d61_prescription_delete on public.chart_files
as restrictive
for delete to authenticated
using (kind <> 'prescription' or (select private.holds_rn_role(agency_id)));

-- The stored script object: only an RN may delete it. Restrictive policies
-- on storage.objects apply to every bucket, so the clause passes anything
-- that is not a script object in care-plan-docs.
drop policy if exists care_plan_docs_d61_prescription_delete on storage.objects;
create policy care_plan_docs_d61_prescription_delete on storage.objects
as restrictive
for delete to authenticated
using (
  -- CASE, not OR: other buckets' paths need not start with a uuid, and SQL
  -- does not promise to evaluate OR left to right.
  case
    when bucket_id <> 'care-plan-docs' then true
    when not exists (
      select 1 from public.chart_files f
      where f.storage_path = storage.objects.name
        and f.kind = 'prescription'
    ) then true
    else (select private.holds_rn_role((storage.foldername(name))[1]::uuid))
  end
);

-- ── 1 + 2. Order guard: RN on every write, script before activation ─────
create or replace function private.medication_orders_d61_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_file record;
begin
  -- Service-role / migration writes carry no user; RLS is not in play there.
  if v_uid is not null then
    if tg_op = 'INSERT' then
      if new.source is distinct from 'pcsp'
         and not (select private.holds_rn_role(new.agency_id)) then
        raise exception 'Only an RN can add a medication order.'
          using errcode = 'insufficient_privilege';
      end if;
    elsif not (select private.holds_rn_role(new.agency_id)) then
      raise exception 'Only an RN can change a medication order (edit, activate, discard, discontinue, or attach its script).'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  if tg_op = 'UPDATE'
     and new.prescription_file_id is distinct from old.prescription_file_id
     and old.status not in ('draft', 'active') then
    raise exception 'A script can only be attached to a draft or active order.'
      using errcode = 'check_violation';
  end if;

  if new.prescription_file_id is not null
     and (tg_op = 'INSERT' or new.prescription_file_id is distinct from old.prescription_file_id) then
    select f.kind, f.individual_id into v_file
    from public.chart_files f
    where f.id = new.prescription_file_id and f.agency_id = new.agency_id;
    if not found or v_file.kind <> 'prescription' or v_file.individual_id <> new.individual_id then
      raise exception 'The script must be a prescription uploaded to this Individual''s chart.'
        using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status = 'draft' and new.status = 'active'
     and new.prescription_file_id is null then
    raise exception 'This order cannot be activated yet: the prescription (script) for % has not been uploaded. Upload the script, then activate.',
      new.medication_name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists medication_orders_d61_guard on public.medication_orders;
create trigger medication_orders_d61_guard
before insert or update on public.medication_orders
for each row execute function private.medication_orders_d61_guard();

-- ── 3. Keep the MAR medication's script link in step with its order ─────
create or replace function private.medication_orders_d61_sync_script()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'active'
     and new.medication_id is not null
     and (old.status is distinct from new.status
          or old.prescription_file_id is distinct from new.prescription_file_id) then
    update public.medications
    set prescription_file_id = new.prescription_file_id
    where id = new.medication_id
      and agency_id = new.agency_id
      and prescription_file_id is distinct from new.prescription_file_id;
  end if;
  return null;
end;
$$;

drop trigger if exists medication_orders_d61_sync_script on public.medication_orders;
create trigger medication_orders_d61_sync_script
after update on public.medication_orders
for each row execute function private.medication_orders_d61_sync_script();

-- ── Path B column guard on public.medications ───────────────────────────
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
  if (new.name, new.strength, new.kind, new.source_order_id, new.prescription_file_id)
     is distinct from
     (old.name, old.strength, old.kind, old.source_order_id, old.prescription_file_id)
     and not (select private.holds_rn_role(new.agency_id)) then
    raise exception 'Only an RN can change what a medication is (name, strength, kind, its order or its script).'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

drop trigger if exists medications_d61_column_guard on public.medications;
create trigger medications_d61_column_guard
before update on public.medications
for each row execute function private.medications_d61_column_guard();

commit;
