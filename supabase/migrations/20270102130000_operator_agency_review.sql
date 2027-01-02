-- ============================================================================
-- Approving or rejecting an agency goes through one recorded decision
--
-- The operator's browser updated agencies.status directly. The database kept
-- no record of who decided or why, and "a rejection is final" was checked only
-- in the app, from a status read a moment earlier: a second open tab could
-- reject an agency that had just been approved, and lock its staff out.
--
-- Now only operator_transition_agency changes the status. It locks the agency,
-- accepts a decision on a waiting application once, and writes the decision
-- and the Activity log entry in the same transaction, naming the caller.
--
-- Setting up an agency (create-agency, service role) is unchanged.
-- Idempotent.
-- ============================================================================

begin;

-- Stricter than is_platform_admin(): the account must also be in use, with
-- its temporary password replaced.
create or replace function private.require_operator()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and platform_admin and active and not must_change_password
  ) then
    raise exception 'Operator access required.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_operator() from public, anon;
grant execute on function private.require_operator() to authenticated;

-- The operator's own record of each decision. Agencies cannot read it.
create table if not exists public.operator_agency_lifecycle (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id),
  actor_id uuid not null references public.profiles (id),
  from_status text not null,
  to_status text not null,
  reason text not null check (length(trim(reason)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists operator_agency_lifecycle_agency_idx
  on public.operator_agency_lifecycle (agency_id, created_at desc);
alter table public.operator_agency_lifecycle enable row level security;
revoke all on public.operator_agency_lifecycle from anon, authenticated;
grant select on public.operator_agency_lifecycle to authenticated;
drop policy if exists operator_lifecycle_read on public.operator_agency_lifecycle;
create policy operator_lifecycle_read on public.operator_agency_lifecycle
for select to authenticated using ((select private.is_platform_admin()));

-- Family viewer accounts are kept out of every table, this one included.
select private.apply_viewer_guard_all();

create or replace function private.forbid_lifecycle_mutation()
returns trigger language plpgsql set search_path = ''
as $$
begin
  raise exception 'Agency decisions cannot be changed or removed.';
end;
$$;
drop trigger if exists operator_lifecycle_immutable on public.operator_agency_lifecycle;
create trigger operator_lifecycle_immutable
before update or delete on public.operator_agency_lifecycle
for each row execute function private.forbid_lifecycle_mutation();

-- No direct status writes. The table-level grant goes too: while it stands,
-- revoking the one column changes nothing.
drop policy if exists agencies_platform_update on public.agencies;
revoke update on public.agencies from anon, authenticated;
revoke update (status) on public.agencies from anon, authenticated;

-- The entry is written only by the function below.
drop policy if exists agency_review_audit_server_only on public.audit_events;
create policy agency_review_audit_server_only on public.audit_events as restrictive
for insert to authenticated
with check (action <> 'agency.status');

create or replace function public.operator_transition_agency(
  p_agency_id uuid, p_status text, p_reason text
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_agency public.agencies%rowtype;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform private.require_operator();
  if p_status is null or p_status not in ('active', 'rejected') then
    raise exception 'Choose approve or reject.';
  end if;
  if length(v_reason) not between 1 and 1000 then
    raise exception 'Add a reason of up to 1,000 characters.';
  end if;

  select * into v_agency from public.agencies where id = p_agency_id for update;
  if not found then
    raise exception 'Agency not found.';
  end if;
  if v_agency.status = 'rejected' then
    raise exception 'A rejection is final, so this agency can''t change status. Its code is free for a new application.';
  end if;
  if v_agency.status <> 'pending' then
    raise exception 'This agency has already been approved.';
  end if;

  update public.agencies set status = p_status where id = v_agency.id;
  insert into public.operator_agency_lifecycle (agency_id, actor_id, from_status, to_status, reason)
  values (v_agency.id, auth.uid(), v_agency.status, p_status, v_reason);
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_agency.id, auth.uid(), 'agency.status', 'agency', v_agency.id,
    v_agency.name || case p_status when 'active' then ' approved: ' else ' rejected: ' end || v_reason,
    jsonb_build_object('from', v_agency.status, 'to', p_status));
end;
$$;
revoke all on function public.operator_transition_agency(uuid, text, text) from public, anon;
grant execute on function public.operator_transition_agency(uuid, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
