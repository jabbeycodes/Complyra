-- ACCOUNT DELETION (Apple App Store guideline 5.1.1(v), approved 2026-12-04).
--
-- The person deletes their own account from inside the app. This function is
-- the database half, run as the person (auth.uid()); the delete-account
-- server function then removes the signature files and soft-deletes the
-- sign-in (only the service role can do that). Soft delete keeps the auth
-- row, so records the person already signed keep their author.
--
-- At once: memberships end, active staff assignments end today, email and
-- username are cleared (home_agency_id stays: HR rows reference
-- profiles (id, home_agency_id)), the saved signature and initials are removed, the
-- profile is inactive and marked deleted, each agency's administrators are
-- told and the audit is written. Signed records stay under the person's name
-- for Medicaid/DMH retention.
--
-- Refused: an agency's only administrator, the platform owner, and the
-- shared demo agency (provider code EVERGREEN-MO). Safe to run twice.

alter table public.profiles add column if not exists deleted_at timestamptz;

create or replace function public.prepare_account_deletion()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_paths jsonb := '[]'::jsonb;
  v_today date := (now() at time zone 'America/Chicago')::date;
  m record;
begin
  if v_uid is null then
    raise exception 'Sign in to delete your account.' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'Account not found.' using errcode = '42501';
  end if;

  -- Already done: a retry after the sign-in step failed.
  if v_profile.deleted_at is not null then
    return jsonb_build_object('signaturePaths', '[]'::jsonb);
  end if;

  if v_profile.platform_admin then
    raise exception 'The platform owner account can''t be deleted from the app.';
  end if;

  for m in
    select ms.agency_id, coalesce(ms.role_key, ms.role::text) as role_key, a.agency_code
    from public.memberships ms
    join public.agencies a on a.id = ms.agency_id
    where ms.user_id = v_uid
  loop
    if upper(coalesce(m.agency_code, '')) = 'EVERGREEN-MO' then
      raise exception 'This is the shared demo account, so it can''t be deleted.';
    end if;
    if m.role_key = 'administrator' and not exists (
      select 1
      from public.memberships o
      join public.profiles op on op.id = o.user_id
      where o.agency_id = m.agency_id
        and o.user_id <> v_uid
        and coalesce(o.role_key, o.role::text) = 'administrator'
        and op.active
        and (o.expires_on is null or o.expires_on >= v_today)
    ) then
      raise exception 'You''re your agency''s only administrator. Give another person the administrator role first.';
    end if;
  end loop;

  select coalesce(jsonb_build_array(us.signature_path, us.initials_path), '[]'::jsonb)
    into v_paths
  from public.user_signatures us where us.user_id = v_uid;
  v_paths := coalesce(v_paths, '[]'::jsonb);

  for m in select ms.agency_id from public.memberships ms where ms.user_id = v_uid loop
    insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id)
    values (
      m.agency_id, 'administrator', 'account_deleted',
      'A staff member deleted their account',
      v_profile.full_name || ' deleted their Complyrer account. Records they signed are kept.',
      '/staff', 'profile', v_uid::text
    );
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (
      m.agency_id, v_uid, 'account.deleted', 'profile', v_uid,
      v_profile.full_name || ' deleted their account from the app'
    );
  end loop;

  delete from public.user_signatures where user_id = v_uid;
  update public.staff_assignments
     set ends_on = v_today
   where user_id = v_uid and (ends_on is null or ends_on > v_today);
  delete from public.memberships where user_id = v_uid;

  perform set_config('complyra.allow_identity_update', 'on', true);
  update public.profiles
     set active = false,
         deleted_at = now(),
         email = 'deleted-' || v_uid::text || '@deleted.invalid',
         username = null
   where id = v_uid;
  perform set_config('complyra.allow_identity_update', 'off', true);

  return jsonb_build_object('signaturePaths', v_paths);
end;
$$;

revoke all on function public.prepare_account_deletion() from public, anon;
grant execute on function public.prepare_account_deletion() to authenticated;
