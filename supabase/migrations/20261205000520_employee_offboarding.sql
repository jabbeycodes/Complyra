-- Keep profile and membership IDs stable for notes, signatures, and payroll.
alter table public.profiles add column access_revoked_at timestamptz;

create function private.guard_access_revocation_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' then
    new.access_revoked_at := old.access_revoked_at;
  end if;
  return new;
end;
$$;
create trigger guard_access_revocation_stamp before update on public.profiles
for each row execute function private.guard_access_revocation_stamp();

-- Snapshots preserve each separation checklist, including after a rehire.
create table private.employee_offboardings (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies on delete cascade,
  user_id uuid not null references public.profiles,
  terminated_on date not null,
  reason text not null,
  items jsonb not null,
  opened_by uuid not null references public.profiles,
  opened_at timestamptz not null default clock_timestamp(),
  rehired_by uuid references public.profiles,
  rehired_at timestamptz
);
create unique index employee_open_offboarding
  on private.employee_offboardings (user_id) where rehired_at is null;
create index employee_offboarding_history on private.employee_offboardings (agency_id, user_id, opened_at desc);
revoke all on private.employee_offboardings from public, anon, authenticated;

-- GoTrue bans new sign-ins and deletes sessions. Already issued JWTs also
-- need server-side enforcement until their expiry, including after rehire.
create function private.employment_session_valid() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.access_revoked_at is not null
      and (not p.active or not exists (
        select 1 from auth.sessions s where s.user_id = p.id
          and s.id::text = auth.jwt()->>'session_id'
          and s.created_at > p.access_revoked_at
      ))
  );
$$;
revoke all on function private.employment_session_valid() from public, anon;
grant execute on function private.employment_session_valid() to authenticated;

create function public.enforce_employment_session() returns void
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return;
  end if;
  if not private.employment_session_valid() then
    raise exception 'This session was revoked. Sign in again.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.enforce_employment_session() from public;
grant execute on function public.enforce_employment_session() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'public.enforce_employment_session';
notify pgrst, 'reload config';

-- Storage and Realtime do not execute PostgREST's pre-request hook.
create policy employment_session_required on storage.objects as restrictive
for all to authenticated using ((select private.employment_session_valid()))
with check ((select private.employment_session_valid()));

do $$
declare relation record;
begin
  for relation in
    select schemaname, tablename from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
  loop
    execute format('create policy employment_session_required on %I.%I as restrictive
      for select to authenticated using ((select private.employment_session_valid()))',
      relation.schemaname, relation.tablename);
  end loop;
end;
$$;

create function public.employee_offboarding(
  p_agency uuid, p_employee uuid, p_action text default 'view',
  p_date date default null, p_reason text default null, p_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  employee public.profiles;
  episode private.employee_offboardings;
  target_role text;
  today date := (now() at time zone 'America/Chicago')::date;
  reason text := nullif(btrim(p_reason), '');
  item_index integer;
begin
  if not private.employment_session_valid() or not private.has_agency(p_agency)
    or not private.role_key_in(p_agency, array['administrator','hr'])
    or not private.has_permission(p_agency, 'members.manage_employment')
  then raise exception 'Employment management is unavailable.' using errcode = '42501'; end if;

  if p_action in ('deactivate','reactivate') then
    -- Serialize changes that can affect the agency's last administrator.
    perform 1 from public.agencies where id = p_agency for update;
    if not private.employment_session_valid() or not private.has_agency(p_agency) then
      raise exception 'Employment management is unavailable.' using errcode = '42501';
    end if;
  end if;

  select * into employee from public.profiles where id = p_employee
    and home_agency_id = p_agency and not platform_admin for update;
  select coalesce(m.role_key, m.role::text) into target_role from public.memberships m
    where m.user_id = p_employee and m.agency_id = p_agency;
  if employee.id is null or target_role is null then
    raise exception 'Staff account unavailable.' using errcode = '42501';
  end if;

  select * into episode from private.employee_offboardings
    where user_id = p_employee and agency_id = p_agency and rehired_at is null;

  if p_action in ('deactivate','reactivate') then
    if p_employee = actor
      or (target_role in ('administrator','compliance_admin')
        and not private.role_key_in(p_agency, array['administrator']))
      or exists (select 1 from public.memberships where user_id = p_employee and agency_id <> p_agency)
    then raise exception 'You cannot change access for this account.' using errcode = '42501'; end if;
  end if;

  if p_action = 'deactivate' and employee.active then
    if p_date is null or p_date > today or p_date < employee.hired_on
      or reason is null or length(reason) > 2000 then
      raise exception 'Enter a valid termination date and reason.';
    end if;
    update auth.users set banned_until = '9999-01-01 UTC'::timestamptz where id = p_employee;
    if not found then raise exception 'Hosted account unavailable.'; end if;
    delete from auth.sessions where user_id = p_employee;
    perform set_config('complyra.allow_identity_update', 'on', true);
    update public.profiles set active = false, access_revoked_at = clock_timestamp() where id = p_employee;
    perform set_config('complyra.allow_identity_update', 'off', true);
    insert into private.employee_offboardings (agency_id, user_id, terminated_on, reason, items, opened_by)
    values (p_agency, p_employee, p_date, reason, jsonb_build_array(
      jsonb_build_object('key','final-timecard','label','Final timecard confirmed','satisfied',false),
      jsonb_build_object('key','access','label','Access revoked','satisfied',true,'completedBy',actor,'completedAt',clock_timestamp()),
      jsonb_build_object('key','property','label','Property and equipment returned','satisfied',false),
      jsonb_build_object('key','exit-items','label','Exit items completed','satisfied',false)
    ), actor);
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id)
    values (p_agency, actor, 'employee.deactivated', 'profile', p_employee);
  elsif p_action = 'reactivate' and episode.id is not null then
    if exists (select 1 from public.memberships m where m.user_id = p_employee
      and m.agency_id = p_agency and m.expires_on < today) then
      raise exception 'Update the expired membership in Manage access before reactivating this account.';
    end if;
    update auth.users set banned_until = null where id = p_employee;
    if not found then raise exception 'Hosted account unavailable.'; end if;
    perform set_config('complyra.allow_identity_update', 'on', true);
    update public.profiles set active = true where id = p_employee;
    perform set_config('complyra.allow_identity_update', 'off', true);
    update private.employee_offboardings set rehired_at = clock_timestamp(), rehired_by = actor
      where id = episode.id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id)
    values (p_agency, actor, 'employee.reactivated', 'profile', p_employee);
  elsif p_action = 'complete' then
    select (ordinality - 1)::integer into item_index
      from jsonb_array_elements(episode.items) with ordinality as check_item(item, ordinality)
      where item->>'key' = p_key and not (item->>'satisfied')::boolean;
    if item_index is null then raise exception 'Choose an outstanding offboarding item.'; end if;
    update private.employee_offboardings
      set items = jsonb_set(items, array[item_index::text], (items->item_index) || jsonb_build_object(
        'satisfied',true,'completedBy',actor,'completedAt',clock_timestamp()))
      where id = episode.id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata)
    values (p_agency, actor, 'employee.offboarding_item_completed', 'profile', p_employee, jsonb_build_object('key',p_key));
  elsif p_action <> 'view' then
    raise exception 'The account is no longer eligible for this change.';
  end if;

  return (
    select jsonb_build_object('startDate', p.hired_on, 'status', case
      when p.active then 'active'
      when exists (select 1 from private.employee_offboardings e where e.user_id = p.id and e.rehired_at is null) then 'terminated'
      else 'inactive' end,
      'history', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'terminatedOn', e.terminated_on, 'reason', e.reason,
        'openedBy', opened.full_name, 'openedAt', e.opened_at, 'rehiredBy', rehired.full_name,
        'rehiredAt', e.rehired_at, 'items', e.items
      ) order by e.opened_at desc)
      from private.employee_offboardings e join public.profiles opened on opened.id = e.opened_by
      left join public.profiles rehired on rehired.id = e.rehired_by
      where e.user_id = p.id and e.agency_id = p_agency), '[]'::jsonb))
    from public.profiles p where p.id = p_employee
  );
end;
$$;
revoke all on function public.employee_offboarding(uuid,uuid,text,date,text,text) from public, anon;
grant execute on function public.employee_offboarding(uuid,uuid,text,date,text,text) to authenticated;

-- Candidate Intake and Employee Hub report the same employment lifecycle.
alter function private.employee_onboarding_view(uuid) rename to employee_onboarding_progress;
create function private.employee_onboarding_view(p_employee uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.employee_onboarding_progress(p_employee) ||
    case when exists (
      select 1 from private.employee_offboardings e where e.user_id = p_employee and e.rehired_at is null
    ) then '{"status":"terminated"}'::jsonb else '{}'::jsonb end;
$$;
revoke all on function private.employee_onboarding_view(uuid) from public, anon, authenticated;

-- Shared kiosk devices use a PIN instead of GoTrue.
alter function public.verify_kiosk_pin(text,text,text) set schema private;
revoke all on function private.verify_kiosk_pin(text,text,text) from public, anon, authenticated;
create function public.verify_kiosk_pin(p_token text, p_employee_id text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.hr_kiosk_tokens t
    join public.hr_clock_credentials c on c.agency_id = t.agency_id
    join public.profiles p on p.id = c.staff_id
    where t.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and t.active and t.revoked_at is null and c.employee_id_number = p_employee_id and not p.active
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad_pin', 'attempts_left', null);
  end if;
  return private.verify_kiosk_pin(p_token, p_employee_id, p_pin);
end;
$$;
revoke all on function public.verify_kiosk_pin(text,text,text) from public;
grant execute on function public.verify_kiosk_pin(text,text,text) to anon, authenticated;

create function private.guard_inactive_kiosk_punch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.verification_method = 'kiosk_pin' and exists (
    select 1 from public.profiles p where p.id = new.staff_id and not p.active for share
  ) then
    raise exception 'This staff account is inactive.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_inactive_kiosk_punch before insert on public.hr_punches
for each row execute function private.guard_inactive_kiosk_punch();
