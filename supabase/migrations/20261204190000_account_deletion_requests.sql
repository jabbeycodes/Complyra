-- In-app account deletion requests (App Store Guideline 5.1.1(v)).
--
-- Any signed-in person can ask for their Complyrer account to be deleted from
-- Settings -> Your account. The Complyrer operator finishes the request within
-- 30 days: removes the login and personal profile and keeps the records the
-- agency must retain by law. Rows are only written through the security
-- definer functions below; there are no insert, update or delete policies.

create table public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  agency_id uuid references public.agencies (id) on delete set null,
  reason text not null default '' check (char_length(reason) <= 500),
  status text not null default 'pending' check (status in ('pending', 'completed')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  completed_by uuid references public.profiles (id) on delete set null,
  check ((status = 'completed') = (completed_at is not null))
);

-- One open request per person.
create unique index account_deletion_requests_one_pending_idx
  on public.account_deletion_requests (user_id)
  where status = 'pending';

create index account_deletion_requests_status_idx
  on public.account_deletion_requests (status, requested_at);

alter table public.account_deletion_requests enable row level security;

create policy account_deletion_requests_select
  on public.account_deletion_requests
  for select
  to authenticated
  using (user_id = auth.uid() or private.is_platform_admin());

revoke insert, update, delete on public.account_deletion_requests from authenticated, anon;
grant select on public.account_deletion_requests to authenticated;

-- Shape every function below returns.
create or replace function private.account_deletion_request_row(p_id uuid)
returns table (
  id uuid,
  user_id uuid,
  agency_id uuid,
  full_name text,
  email text,
  agency_name text,
  reason text,
  status text,
  requested_at timestamptz,
  completed_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.user_id, r.agency_id, p.full_name, p.email, a.name,
         r.reason, r.status, r.requested_at, r.completed_at
  from public.account_deletion_requests r
  join public.profiles p on p.id = r.user_id
  left join public.agencies a on a.id = r.agency_id
  where r.id = p_id;
$$;

revoke all on function private.account_deletion_request_row(uuid) from public;

create or replace function public.my_account_deletion_request()
returns table (
  id uuid,
  user_id uuid,
  agency_id uuid,
  full_name text,
  email text,
  agency_name text,
  reason text,
  status text,
  requested_at timestamptz,
  completed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to continue.';
  end if;
  select r.id into v_id
  from public.account_deletion_requests r
  where r.user_id = auth.uid()
  order by (r.status = 'pending') desc, r.requested_at desc
  limit 1;
  if v_id is null then
    return;
  end if;
  return query select * from private.account_deletion_request_row(v_id);
end;
$$;

create or replace function public.request_account_deletion(p_reason text default '')
returns table (
  id uuid,
  user_id uuid,
  agency_id uuid,
  full_name text,
  email text,
  agency_name text,
  reason text,
  status text,
  requested_at timestamptz,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
  v_agency uuid;
  v_name text;
begin
  if v_user is null then
    raise exception 'Sign in to continue.';
  end if;

  select r.id into v_id
  from public.account_deletion_requests r
  where r.user_id = v_user and r.status = 'pending';

  if v_id is null then
    select coalesce(
             p.home_agency_id,
             (select m.agency_id from public.memberships m
              where m.user_id = v_user order by m.created_at limit 1)
           ),
           p.full_name
      into v_agency, v_name
    from public.profiles p
    where p.id = v_user;

    insert into public.account_deletion_requests (user_id, agency_id, reason)
    values (v_user, v_agency, left(btrim(coalesce(p_reason, '')), 500))
    returning account_deletion_requests.id into v_id;

    if v_agency is not null then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
      values (
        v_agency,
        v_user,
        'account.deletion_requested',
        'profile',
        v_user,
        coalesce(v_name, 'A member') || ' asked for their Complyrer account to be deleted.'
      );
    end if;
  end if;

  return query select * from private.account_deletion_request_row(v_id);
end;
$$;

create or replace function public.list_account_deletion_requests()
returns table (
  id uuid,
  user_id uuid,
  agency_id uuid,
  full_name text,
  email text,
  agency_name text,
  reason text,
  status text,
  requested_at timestamptz,
  completed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'Only the Complyrer operator can see account deletion requests.';
  end if;
  return query
    select r.id, r.user_id, r.agency_id, p.full_name, p.email, a.name,
           r.reason, r.status, r.requested_at, r.completed_at
    from public.account_deletion_requests r
    join public.profiles p on p.id = r.user_id
    left join public.agencies a on a.id = r.agency_id
    order by (r.status = 'pending') desc, r.requested_at;
end;
$$;

create or replace function public.complete_account_deletion_request(p_id uuid)
returns table (
  id uuid,
  user_id uuid,
  agency_id uuid,
  full_name text,
  email text,
  agency_name text,
  reason text,
  status text,
  requested_at timestamptz,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.account_deletion_requests%rowtype;
  v_name text;
begin
  if not private.is_platform_admin() then
    raise exception 'Only the Complyrer operator can finish account deletion requests.';
  end if;

  select * into v_row
  from public.account_deletion_requests r
  where r.id = p_id
  for update;

  if not found then
    raise exception 'That deletion request no longer exists.';
  end if;
  if v_row.status = 'completed' then
    raise exception 'That deletion request is already marked done.';
  end if;

  update public.account_deletion_requests r
  set status = 'completed', completed_at = now(), completed_by = auth.uid()
  where r.id = p_id;

  if v_row.agency_id is not null then
    select p.full_name into v_name from public.profiles p where p.id = v_row.user_id;
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail)
    values (
      v_row.agency_id,
      auth.uid(),
      'account.deletion_completed',
      'profile',
      v_row.user_id,
      'Account deletion for ' || coalesce(v_name, 'a member') || ' marked done.'
    );
  end if;

  return query select * from private.account_deletion_request_row(p_id);
end;
$$;

revoke all on function public.my_account_deletion_request() from public;
revoke all on function public.request_account_deletion(text) from public;
revoke all on function public.list_account_deletion_requests() from public;
revoke all on function public.complete_account_deletion_request(uuid) from public;
grant execute on function public.my_account_deletion_request() to authenticated;
grant execute on function public.request_account_deletion(text) to authenticated;
grant execute on function public.list_account_deletion_requests() to authenticated;
grant execute on function public.complete_account_deletion_request(uuid) to authenticated;
