-- Phase 0 / audit S1: sign-in no longer exposes account emails to anyone.
--
-- Before: public.resolve_login(agency_code, username) was granted to anon and
-- returned the account email and must_change_password for any guessed
-- username. Anyone holding a provider code could list emails, and the
-- email-prefix fallback picked an arbitrary row when two people collided.
--
-- After: the browser calls the `sign-in` edge function with code, username and
-- password. The function (service role) resolves the account with
-- public.sign_in_resolve(), checks the throttle, signs in, and returns only a
-- session. Unknown username and wrong password give the same answer.
--
-- DEPLOY ORDER: `supabase functions deploy sign-in`, then `supabase db push`,
-- then the web app straight away. Between the push and the web deploy the old
-- web app cannot sign anyone in (resolve_login is gone).

-- ---------------------------------------------------------------------------
-- Throttle store (private: not reachable through the API)
-- ---------------------------------------------------------------------------

create table if not exists private.sign_in_failures (
  id bigserial primary key,
  throttle_key text not null,
  failed_at timestamptz not null default now()
);

create index if not exists sign_in_failures_key_time
  on private.sign_in_failures (throttle_key, failed_at desc);

alter table private.sign_in_failures enable row level security;
alter table private.sign_in_failures force row level security;
-- No policies: only the security-definer functions below touch it.

-- ---------------------------------------------------------------------------
-- Resolve an account (service role only)
-- ---------------------------------------------------------------------------

-- Returns one row, or none when there is no match OR the match is ambiguous.
-- Ranking keeps F-2 (20261112220000): when a code is shared by a rejected row
-- and a live row, the live agency wins; a username only on the rejected row
-- still resolves so that person reaches the "not approved" screen. An exact
-- username beats an email-prefix match. Two rows tied at the best rank are
-- ambiguous and resolve to nothing rather than to an arbitrary person.
create or replace function public.sign_in_resolve(p_agency_code text, p_username text)
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = public
as $$
  with candidates as (
    select
      p.id as user_id,
      p.email,
      (a.status = 'rejected')::int as rejected_rank,
      (lower(p.username) is distinct from lower(trim(p_username)))::int as prefix_rank
    from public.profiles p
    join public.agencies a on a.id = p.home_agency_id
    where a.agency_code = public.normalize_agency_code(p_agency_code)
      and p.active = true
      and a.active = true
      and (
        lower(p.username) = lower(trim(p_username))
        or lower(split_part(p.email, '@', 1)) = lower(trim(p_username))
      )
  ),
  best as (
    select * from candidates
    order by rejected_rank, prefix_rank
    limit 2
  )
  select b.user_id, b.email
  from best b
  where (select count(*) from best x
         where x.rejected_rank = b.rejected_rank and x.prefix_rank = b.prefix_rank) = 1
  order by b.rejected_rank, b.prefix_rank
  limit 1;
$$;

revoke all on function public.sign_in_resolve(text, text) from public, anon, authenticated;
grant execute on function public.sign_in_resolve(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Throttle (service role only)
-- ---------------------------------------------------------------------------

-- True when every key is under its limit of failures in the window.
-- p_keys and p_limits are parallel arrays.
create or replace function public.sign_in_allowed(
  p_keys text[],
  p_limits int[],
  p_window_minutes int default 15
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  i int;
begin
  if p_keys is null or p_limits is null
     or coalesce(array_length(p_keys, 1), 0) <> coalesce(array_length(p_limits, 1), 0) then
    raise exception 'sign_in_allowed: keys and limits must be the same length';
  end if;
  for i in 1 .. coalesce(array_length(p_keys, 1), 0) loop
    if (
      select count(*) from private.sign_in_failures f
      where f.throttle_key = p_keys[i]
        and f.failed_at > now() - make_interval(mins => p_window_minutes)
    ) >= p_limits[i] then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create or replace function public.sign_in_record_failure(p_keys text[])
returns void
language sql
security definer
set search_path = public
as $$
  insert into private.sign_in_failures (throttle_key)
  select k from unnest(p_keys) as k where k is not null and k <> '';
  -- Keep the table small: nothing older than a day matters.
  delete from private.sign_in_failures where failed_at < now() - interval '1 day';
$$;

create or replace function public.sign_in_clear(p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from private.sign_in_failures where throttle_key = p_key;
$$;

revoke all on function public.sign_in_allowed(text[], int[], int) from public, anon, authenticated;
revoke all on function public.sign_in_record_failure(text[]) from public, anon, authenticated;
revoke all on function public.sign_in_clear(text) from public, anon, authenticated;
grant execute on function public.sign_in_allowed(text[], int[], int) to service_role;
grant execute on function public.sign_in_record_failure(text[]) to service_role;
grant execute on function public.sign_in_clear(text) to service_role;

-- ---------------------------------------------------------------------------
-- Retire the public lookup
-- ---------------------------------------------------------------------------

drop function if exists public.resolve_login(text, text);
