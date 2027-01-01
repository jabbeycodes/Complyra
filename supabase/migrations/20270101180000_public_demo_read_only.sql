-- ============================================================================
-- The public demo sign-in can look around and change nothing
--
-- The sign-in page publishes a working username and password for the fictional
-- Evergreen agency, and every seeded Evergreen account shares that password.
-- To the database those were ordinary staff: a visitor could rewrite records
-- for the next visitor, add files and accounts, or change the password and
-- lock everyone out. Nothing puts the demo back.
--
-- One rule at the three doors into the database, instead of a policy on every
-- table: about 300 SECURITY DEFINER functions write past RLS, so table policies
-- alone would not hold, and each new table would have to remember.
--
--   1. Tables and functions (PostgREST). The request hook already in place
--      turns the caller's transaction read-only. PostgreSQL then refuses every
--      write with 25006, inside SECURITY DEFINER functions too, and a
--      transaction cannot be turned back once it has run a query.
--   2. Files (Storage) do not run the hook: restrictive policies.
--   3. Sign-ins (Auth) do not either: a trigger on auth.users.
--
-- Edge functions that write with the service key ask demo_writes_locked()
-- for themselves (supabase/functions/_shared/demo-lock.ts).
--
-- Who is held: accounts whose home is a listed demo agency. Not held: tester
-- accounts there (username qa.*, private passwords), the platform owner, and
-- everyone else. Nobody gains any access.
--
-- To refresh the demo's records, the owner opens it in the SQL editor:
--   update private.demo_agencies set writes_open_until = now() + interval '1 hour';
-- It closes by itself. See docs/public-demo.md.
--
-- A database without the demo agency (CI, a new project) lists nothing.
-- Idempotent.
-- ============================================================================

begin;

create table if not exists private.demo_agencies (
  agency_id uuid primary key references public.agencies(id) on delete cascade,
  writes_open_until timestamptz
);
alter table private.demo_agencies enable row level security;
revoke all on table private.demo_agencies from public, anon, authenticated;

insert into private.demo_agencies (agency_id)
select id from public.agencies where upper(agency_code) = 'EVERGREEN-MO'
on conflict (agency_id) do nothing;

create or replace function private.demo_account_locked(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join private.demo_agencies d
      on d.agency_id = p.home_agency_id
      or (p.home_agency_id is null and exists (
        select 1 from public.memberships m where m.user_id = p.id and m.agency_id = d.agency_id))
    where p.id = p_user
      and not p.platform_admin
      and coalesce(p.username, '') not like 'qa.%'
      and (d.writes_open_until is null or d.writes_open_until <= now())
  );
$$;
revoke all on function private.demo_account_locked(uuid) from public, anon, authenticated;

-- The caller's own answer, for the hook, the app and the edge functions.
create or replace function public.demo_writes_locked()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.demo_account_locked((select auth.uid())) $$;
revoke all on function public.demo_writes_locked() from public, anon;
grant execute on function public.demo_writes_locked() to authenticated, service_role;

-- 1. Tables and functions. The session check is unchanged (20261205100000).
create or replace function public.require_live_auth_session()
returns void language plpgsql volatile set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' then
    if auth.jwt()->>'session_id' is not null and not public.password_session_active() then
      raise sqlstate 'PT401' using message = 'Your session has ended. Sign in again.';
    end if;
    if public.demo_writes_locked() then
      perform set_config('transaction_read_only', 'on', true);
    end if;
  end if;
end;
$$;
revoke all on function public.require_live_auth_session() from public;
grant execute on function public.require_live_auth_session() to anon, authenticated, service_role;

-- 2. Files. Raises instead of answering false, so the person reads why. Not
-- with 25006: Storage swaps that code's message for its own.
create or replace function private.demo_files_open()
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if private.demo_account_locked(auth.uid()) then
    raise exception using errcode = 'P0001', message = 'This is the shared demo, so changes are not saved.';
  end if;
  return true;
end;
$$;
revoke all on function private.demo_files_open() from public, anon;
grant execute on function private.demo_files_open() to authenticated;

drop policy if exists public_demo_no_file_insert on storage.objects;
create policy public_demo_no_file_insert on storage.objects as restrictive
for insert to authenticated with check ((select private.demo_files_open()));
drop policy if exists public_demo_no_file_update on storage.objects;
create policy public_demo_no_file_update on storage.objects as restrictive
for update to authenticated using ((select private.demo_files_open())) with check ((select private.demo_files_open()));
drop policy if exists public_demo_no_file_delete on storage.objects;
create policy public_demo_no_file_delete on storage.objects as restrictive
for delete to authenticated using ((select private.demo_files_open()));

-- 3. Sign-ins. Signing in updates this row too, so only these columns count.
create or replace function private.guard_demo_sign_in()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if private.demo_account_locked(old.id) then
    raise sqlstate '25006' using message = 'This is the shared demo, so its sign-in cannot be changed.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_demo_sign_in() from public, anon, authenticated;

drop trigger if exists guard_demo_sign_in on auth.users;
create trigger guard_demo_sign_in before update on auth.users
for each row when (
  old.encrypted_password is distinct from new.encrypted_password
  or old.email is distinct from new.email
  or old.email_change is distinct from new.email_change
  or old.phone is distinct from new.phone
  or old.phone_change is distinct from new.phone_change
  or old.raw_user_meta_data is distinct from new.raw_user_meta_data
)
execute function private.guard_demo_sign_in();

commit;

notify pgrst, 'reload schema';
