-- Certificate expiry reminders: the delivery guard.
--
-- sweep-operating-reminders works out which certificates have reached a
-- configured lead time (expirations.certification_reminder_days, default
-- 60/30/7, plus expired) and builds one notice for the holder and one for
-- each of the agency's HR and Administrator seats. Until now those notices
-- went straight into notifications with the service key, and only the holder
-- ever got one, so HR and Administrators never heard about an expiring
-- certificate.
--
-- queue_certificate_reminders is now the only way the sweep stores them. For
-- every notice it checks, against the database and not the caller:
--   * the certificate exists and belongs to p_agency_id, so a certificate in
--     one agency can never notify another agency;
--   * the holder is still an active member of that agency, and the notice is
--     addressed either to the holder or to that agency's hr or administrator
--     seat;
--   * the notice is a certificate reminder, links to that certificate, and its
--     dedupe key names that certificate and its current expiry date.
-- Anything else is skipped. agency_id, entity_type and entity_id are written
-- from the certificate row.
--
-- Sent log: the existing unique index notifications(agency_id, dedupe_key)
-- (20260915031000) records what was sent. Keys are one per certificate, expiry
-- date, lead time and recipient, so a rerun stores nothing new and a renewal
-- (new expiry date) starts a fresh cycle. Same discipline as every other
-- sweep in this repo; no second table to drift from it.
--
-- Callable by the service role only, like queue_system_notice.
-- UNAPPLIED: hosted application follows merge through the fix lane. Apply this
-- BEFORE deploying the sweep-operating-reminders version that calls it.

create or replace function public.queue_certificate_reminders(
  p_agency_id uuid,
  p_notices jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted integer;
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_agency_id is null then
    raise exception 'An agency is required' using errcode = '22023';
  end if;
  if p_notices is null or jsonb_typeof(p_notices) <> 'array' then
    raise exception 'Notices must be a list' using errcode = '22023';
  end if;

  with incoming as (
    select
      nullif(n->>'user_id', '') as user_id,
      nullif(trim(n->>'role_key'), '') as role_key,
      n->>'type' as type,
      n->>'title' as title,
      n->>'body' as body,
      n->>'deep_link' as deep_link,
      n->>'entity_id' as entity_id,
      nullif(n->>'dedupe_key', '') as dedupe_key
    from jsonb_array_elements(p_notices) as n
    where jsonb_typeof(n) = 'object'
  ),
  checked as (
    select distinct on (i.dedupe_key)
      c.agency_id, c.user_id as holder_id, c.id as certificate_id,
      i.user_id, i.role_key, i.type, i.title, i.body, i.deep_link, i.dedupe_key
    from incoming i
    join public.staff_certificates c
      on c.id::text = i.entity_id
     and c.agency_id = p_agency_id
    where i.type in ('certificate.expiring', 'certificate.expired')
      and i.dedupe_key is not null
      and coalesce(length(trim(i.title)), 0) > 0
      and coalesce(length(trim(i.body)), 0) > 0
      and i.deep_link = '/certificates/' || c.id::text
      and i.dedupe_key like i.type || ':%'
      and position(c.id::text in i.dedupe_key) > 0
      and position(c.expires_on::text in i.dedupe_key) > 0
      -- Only for people still working at the agency, whoever is told.
      and exists (
        select 1 from public.memberships m
        where m.agency_id = c.agency_id
          and m.user_id = c.user_id
          and (m.expires_on is null or m.expires_on >= v_today)
      )
      and (
        (i.role_key is null and i.user_id = c.user_id::text)
        or (
          i.user_id is null
          and i.role_key in ('hr', 'administrator')
          and position(':' || i.role_key || ':' in i.dedupe_key) > 0
        )
      )
    order by i.dedupe_key
  )
  insert into public.notifications (
    agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key
  )
  select
    ck.agency_id,
    case when ck.role_key is null then ck.holder_id end,
    ck.role_key,
    ck.type,
    ck.title,
    ck.body,
    ck.deep_link,
    'certificate',
    ck.certificate_id::text,
    ck.dedupe_key
  from checked ck
  on conflict (agency_id, dedupe_key) do nothing;

  get diagnostics inserted = row_count;
  return inserted;
end;
$$;

revoke all on function public.queue_certificate_reminders(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.queue_certificate_reminders(uuid, jsonb) to service_role;
