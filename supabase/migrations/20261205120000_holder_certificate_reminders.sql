-- Generate the caller's notices without granting certificate-table access.
-- Match latestCertificateReminders and its keys so cron and the bell dedupe
-- against each other, including when both run at once.
create or replace function public.sweep_my_certificate_reminders(p_agency_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_thresholds jsonb;
begin
  if v_user_id is null or not private.has_agency(p_agency_id) then
    return;
  end if;

  v_thresholds := private.rule_value(p_agency_id, null, 'expirations.certification_reminder_days');
  if jsonb_typeof(v_thresholds) is distinct from 'array'
    or v_thresholds = '[]'::jsonb
    or jsonb_path_exists(v_thresholds, '$[*] ? (@.type() != "number")')
  then
    select platform_default into v_thresholds from public.rule_definitions
    where key = 'expirations.certification_reminder_days';
  end if;

  with latest as (
    select distinct on (lower(btrim(cert_name))) id, cert_name, expires_on
    from public.staff_certificates
    where agency_id = p_agency_id and user_id = v_user_id
    order by lower(btrim(cert_name)), expires_on desc, id desc
  ), due as (
    select *, expires_on - v_today as days_left,
      (select trim_scale(min(value::numeric))
       from jsonb_array_elements(v_thresholds) as thresholds(value)
       where expires_on >= v_today and value::numeric >= expires_on - v_today) as band
    from latest
  )
  insert into public.notifications (
    agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key
  )
  select p_agency_id, v_user_id,
    case when days_left < 0 then 'certificate.expired' else 'certificate.expiring' end,
    case when days_left < 0 then 'Certificate expired' else 'Certificate expiring' end,
    case when days_left < 0 then cert_name || ' has expired. Upload a renewed certificate to restore clearance.'
      else cert_name || ' expires in ' || days_left || case when days_left = 1 then ' day' else ' days' end
        || '. Renew it to keep clearance current.'
    end,
    '/certificates/' || id, 'certificate', id::text,
    case when days_left < 0 then 'certificate.expired:' || id || ':' || to_char(expires_on, 'YYYY-MM-DD')
      else 'certificate.expiring:' || id || ':' || to_char(expires_on, 'YYYY-MM-DD') || ':' || band
    end
  from due
  where days_left < 0 or band is not null
  on conflict (agency_id, dedupe_key) do nothing;
end;
$$;

revoke all on function public.sweep_my_certificate_reminders(uuid) from public, anon;
grant execute on function public.sweep_my_certificate_reminders(uuid) to authenticated;
