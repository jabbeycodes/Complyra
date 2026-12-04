-- Individuals' profile photos.
--
-- One current photo per Individual, with a dated record of the earlier ones.
-- Files live in a private bucket as {agency}/{individual}/{photo}.jpg. Staff
-- who can read the Individual see the current photo. A replaced or removed
-- file is readable by the agency's administrators only.
--
-- Who may change photos, whether photograph consent is needed, and when a
-- photo is due for an update are agency settings. The database enforces the
-- first two at the moment of upload; earlier photos are never re-judged.
begin;

-- 1. Agency settings ------------------------------------------------------

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('documentation.photo_editors', 'documentation', 'Who can add or change an Individual''s photo', 'Managers are administrators, program managers and house managers. Staff can only change photos of Individuals they can open.', 'enum', '', '"managers_and_nurses"', null, null, '{managers,managers_and_nurses,all_care_staff}', false, 'agency', 20),
  ('documentation.photo_consent', 'documentation', 'Photograph consent for profile photos', 'Off: not checked. Reminder: staff are told when consent is not on file. Required: no photo without it. A recorded No blocks a photo unless this is off.', 'enum', '', '"reminder"', null, null, '{off,reminder,required}', false, 'agency', 30),
  ('documentation.photo_refresh_months', 'documentation', 'Ask for a new photo after', 'Months since the photo was taken. 0 turns this off.', 'number', 'months', '0', 0, 60, '{}', false, 'agency', 40)
on conflict (key) do nothing;

-- 2. Photo records --------------------------------------------------------

create table public.individual_photos (
  id uuid primary key,
  agency_id uuid not null references public.agencies(id) on delete cascade,
  individual_id uuid not null,
  storage_path text not null unique,
  taken_on date not null,
  uploaded_by uuid references public.profiles(id) on delete set null,
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by_name text,
  end_reason text,
  foreign key (individual_id, agency_id)
    references public.individuals(id, agency_id) on delete cascade,
  check (ended_at is null or length(trim(coalesce(end_reason, ''))) > 0)
);
create unique index individual_photos_one_current
  on public.individual_photos (individual_id) where ended_at is null;
create index individual_photos_history_idx
  on public.individual_photos (agency_id, individual_id, created_at desc);

alter table public.individual_photos enable row level security;
alter table public.individual_photos force row level security;
create policy individual_photos_select on public.individual_photos
for select to authenticated
using (private.can_read_individual(agency_id, individual_id));
revoke all on public.individual_photos from anon, authenticated;
grant select on public.individual_photos to authenticated;

-- 3. Access checks --------------------------------------------------------

create function private.can_edit_individual_photo(p_agency_id uuid, p_individual_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null
    and private.can_read_individual(p_agency_id, p_individual_id)
    and private.role_key_in(p_agency_id,
      case private.rule_value(p_agency_id, null, 'documentation.photo_editors') #>> '{}'
        when 'managers' then '{administrator,program_manager,house_manager}'::text[]
        when 'all_care_staff' then '{administrator,program_manager,house_manager,nurse,dsp}'::text[]
        else '{administrator,program_manager,house_manager,nurse}'::text[]
      end);
$$;

-- 'given', 'declined' or 'missing', from the photograph answer in force today.
create function private.photograph_consent(p_agency_id uuid, p_individual_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select case when coalesce(c.details->>'outcome', '') in ('no', 'none') then 'declined' else 'given' end
    from individual_consents c
    where c.agency_id = p_agency_id and c.individual_id = p_individual_id
      and c.type_id = 'photograph' and private.consent_current(c.id)
    order by (c.details->>'effectiveOn')::date desc, c.created_at desc
    limit 1), 'missing');
$$;

create function private.assert_photo_consent(p_agency_id uuid, p_individual_id uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_mode text := private.rule_value(p_agency_id, null, 'documentation.photo_consent') #>> '{}';
  v_consent text;
begin
  if v_mode = 'off' then return; end if;
  v_consent := private.photograph_consent(p_agency_id, p_individual_id);
  if v_consent = 'declined' then
    raise exception 'Photograph consent was declined. A photo cannot be added.' using errcode = '42501';
  end if;
  if v_mode = 'required' and v_consent <> 'given' then
    raise exception 'Record photograph consent before adding a photo.' using errcode = '42501';
  end if;
end;
$$;

-- Paths are checked here, never cast in a policy: other buckets' names are not ids.
create function private.can_upload_individual_photo(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  return private.can_edit_individual_photo(split_part(p_name, '/', 1)::uuid, split_part(p_name, '/', 2)::uuid);
exception when invalid_text_representation then
  return false;
end;
$$;

create function private.can_view_individual_photo(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from individual_photos p
    where p.storage_path = p_name
      and private.can_read_individual(p.agency_id, p.individual_id)
      and (p.ended_at is null or private.role_key_in(p.agency_id, '{administrator}'))
  );
$$;

revoke all on function private.can_edit_individual_photo(uuid, uuid),
  private.photograph_consent(uuid, uuid), private.assert_photo_consent(uuid, uuid),
  private.can_upload_individual_photo(text), private.can_view_individual_photo(text)
  from public, anon, authenticated;
grant execute on function private.can_upload_individual_photo(text),
  private.can_view_individual_photo(text) to authenticated;

-- 4. Private files --------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('individual-photos', 'individual-photos', false, 1048576, array['image/jpeg']::text[])
on conflict (id) do nothing;

create policy individual_photos_storage_select on storage.objects
for select to authenticated
using (bucket_id = 'individual-photos' and private.can_view_individual_photo(name));

create policy individual_photos_storage_insert on storage.objects
for insert to authenticated
with check (bucket_id = 'individual-photos' and private.can_upload_individual_photo(name));

-- 5. Writes ---------------------------------------------------------------

create function public.add_individual_photo(p_photo_id uuid, p_individual_id uuid, p_taken_on date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_person individuals%rowtype;
  v_path text;
  v_name text;
  v_today date := (now() at time zone 'America/Chicago')::date;
begin
  -- Locked so two uploads at once cannot both become the current photo.
  select * into v_person from individuals where id = p_individual_id for update;
  if not found or not private.can_edit_individual_photo(v_person.agency_id, v_person.id) then
    raise exception 'You do not have permission to change this photo.' using errcode = '42501';
  end if;
  perform private.assert_photo_consent(v_person.agency_id, v_person.id);
  if p_taken_on is null or p_taken_on > v_today then
    raise exception 'The photo date cannot be in the future.';
  end if;
  v_path := v_person.agency_id || '/' || v_person.id || '/' || p_photo_id || '.jpg';
  if not exists (select 1 from storage.objects where bucket_id = 'individual-photos' and name = v_path) then
    raise exception 'The photo did not finish uploading. Try again.';
  end if;
  select full_name into v_name from profiles where id = auth.uid();
  update individual_photos
    set ended_at = now(), ended_by_name = coalesce(v_name, ''), end_reason = 'Replaced by a newer photo'
    where individual_id = v_person.id and ended_at is null;
  insert into individual_photos (id, agency_id, individual_id, storage_path, taken_on, uploaded_by, uploaded_by_name)
  values (p_photo_id, v_person.agency_id, v_person.id, v_path, p_taken_on, auth.uid(), coalesce(v_name, ''));
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_person.agency_id, auth.uid(), 'individual.photo_added', 'individual', v_person.id,
    'Profile photo added for ' || v_person.full_name || ', taken ' || p_taken_on);
end;
$$;

create function public.remove_individual_photo(p_photo_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_photo individual_photos%rowtype;
  v_name text;
  v_person text;
begin
  select * into v_photo from individual_photos where id = p_photo_id and ended_at is null for update;
  if not found or not private.can_edit_individual_photo(v_photo.agency_id, v_photo.individual_id) then
    raise exception 'You do not have permission to change this photo.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Say why the photo is being removed.';
  end if;
  select full_name into v_name from profiles where id = auth.uid();
  select full_name into v_person from individuals where id = v_photo.individual_id;
  update individual_photos
    set ended_at = now(), ended_by_name = coalesce(v_name, ''), end_reason = left(trim(p_reason), 300)
    where id = v_photo.id;
  insert into audit_events (agency_id, actor_id, action, target_type, target_id, detail)
  values (v_photo.agency_id, auth.uid(), 'individual.photo_removed', 'individual', v_photo.individual_id,
    'Profile photo removed for ' || coalesce(v_person, '') || ': ' || left(trim(p_reason), 300));
end;
$$;

revoke all on function public.add_individual_photo(uuid, uuid, date),
  public.remove_individual_photo(uuid, text) from public, anon;
grant execute on function public.add_individual_photo(uuid, uuid, date),
  public.remove_individual_photo(uuid, text) to authenticated;

commit;
