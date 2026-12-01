-- Fillable consultation packets (Health).
--
-- The consultation packet has been a printout: staff take it to the visit
-- and the provider's office writes the findings by hand, then a scan is
-- uploaded to complete the appointment. This table holds the same visit
-- fields filled in the app — one form per appointment — so they save to
-- the appointment and the Individual's chart and print filled in.
--
-- - One row per appointment (unique appointment_id). Draft until signed.
-- - Who filled / signed is stamped by trigger from auth.uid(); the client
--   cannot name someone else.
-- - A signed form is final: no further edits, no un-signing. Corrections go
--   in a new appointment / chart note, as with a paper form.
-- - RLS follows appointments: anyone in the agency who can read the
--   Individual can read it; roles that may complete an appointment (RN, HM,
--   Admin, DPM, PM, DSP) may fill it. No DELETE grant.
-- - Two per-agency rules (rule_definitions, category "health") decide how
--   the provider signs and whether findings are required before signing.

create table public.appointment_consultations (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null,
  individual_id uuid not null,
  appointment_id uuid not null unique,
  reason_for_visit text not null default '',
  findings text not null default '',
  orders_and_changes text not null default '',
  medication_changes text not null default '',
  comments text not null default '',
  follow_up_required boolean,
  follow_up_date date,
  follow_up_details text not null default '',
  provider_name text not null default '',
  -- PNG data URL of a drawn signature; null when the agency allows typed.
  provider_signature text,
  signed_on date,
  status text not null default 'draft' check (status in ('draft', 'signed')),
  filled_by uuid references public.profiles (id) on delete set null,
  filled_by_name text not null default '',
  signed_by uuid references public.profiles (id) on delete set null,
  signed_by_name text not null default '',
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_by_name text not null default '',
  updated_at timestamptz not null default now(),
  unique (id, agency_id),
  foreign key (appointment_id, agency_id)
    references public.appointments (id, agency_id) on delete cascade,
  foreign key (individual_id, agency_id)
    references public.individuals (id, agency_id) on delete cascade,
  constraint appointment_consultations_lengths check (
    char_length(reason_for_visit) <= 4000
    and char_length(findings) <= 8000
    and char_length(orders_and_changes) <= 8000
    and char_length(medication_changes) <= 8000
    and char_length(comments) <= 8000
    and char_length(follow_up_details) <= 4000
    and char_length(provider_name) <= 200
    and (provider_signature is null or char_length(provider_signature) <= 400000)
  ),
  constraint appointment_consultations_signature_png check (
    provider_signature is null or provider_signature like 'data:image/png;base64,%'
  ),
  -- A signed form names the provider and the date it was signed.
  constraint appointment_consultations_signed_complete check (
    status = 'draft'
    or (char_length(btrim(provider_name)) > 0 and signed_on is not null and signed_at is not null)
  ),
  constraint appointment_consultations_follow_up check (
    follow_up_required is true or follow_up_date is null
  )
);

create index appointment_consultations_individual_idx
  on public.appointment_consultations (agency_id, individual_id);

-- ----------------------------------------------------------------------------
-- Guard: stamp who filled / signed, keep the form on its appointment's
-- Individual, refuse removed appointments, and keep a signed form final.
-- ----------------------------------------------------------------------------

create or replace function private.appointment_consultations_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_appt record;
begin
  select a.individual_id, a.deleted_at
    into v_appt
    from public.appointments a
   where a.id = new.appointment_id and a.agency_id = new.agency_id;
  if not found then
    raise exception 'Appointment not found.' using errcode = 'P0001';
  end if;
  if v_appt.individual_id is distinct from new.individual_id then
    raise exception 'The consultation form must belong to the appointment''s Individual.'
      using errcode = 'P0001';
  end if;

  if v_uid is not null then
    v_name := coalesce((select p.full_name from public.profiles p where p.id = v_uid), '');
  end if;

  if tg_op = 'INSERT' then
    if v_appt.deleted_at is not null then
      raise exception 'That appointment was removed.' using errcode = 'P0001';
    end if;
    new.created_at := now();
    new.updated_at := now();
    if v_uid is not null then
      new.filled_by := v_uid;
      new.filled_by_name := v_name;
      new.updated_by := v_uid;
      new.updated_by_name := v_name;
    end if;
  else
    if old.status = 'signed' then
      raise exception 'This consultation form is signed and can no longer be changed.'
        using errcode = 'P0001';
    end if;
    if v_appt.deleted_at is not null then
      raise exception 'That appointment was removed.' using errcode = 'P0001';
    end if;
    -- Identity is fixed at creation.
    new.id := old.id;
    new.agency_id := old.agency_id;
    new.individual_id := old.individual_id;
    new.appointment_id := old.appointment_id;
    new.created_at := old.created_at;
    new.filled_by := old.filled_by;
    new.filled_by_name := old.filled_by_name;
    new.updated_at := now();
    if v_uid is not null then
      new.updated_by := v_uid;
      new.updated_by_name := v_name;
    end if;
  end if;

  if new.status = 'signed' then
    -- The sign-off is recorded by the signed-in staff member, now.
    new.signed_at := now();
    if v_uid is not null then
      new.signed_by := v_uid;
      new.signed_by_name := v_name;
    end if;
  else
    new.signed_at := null;
    new.signed_by := null;
    new.signed_by_name := '';
  end if;
  return new;
end;
$$;

revoke all on function private.appointment_consultations_guard() from public;

create trigger appointment_consultations_guard
before insert or update on public.appointment_consultations
for each row execute function private.appointment_consultations_guard();

-- ----------------------------------------------------------------------------
-- RLS
-- ----------------------------------------------------------------------------

alter table public.appointment_consultations enable row level security;
alter table public.appointment_consultations force row level security;

create policy appointment_consultations_select on public.appointment_consultations
for select to authenticated
using (
  (select private.has_agency(agency_id))
  and (select private.can_read_individual(agency_id, individual_id))
);

create policy appointment_consultations_insert on public.appointment_consultations
for insert to authenticated
with check (
  (select private.has_agency(agency_id))
  and (select private.can_read_individual(agency_id, individual_id))
  and (select private.role_key_in(
    agency_id,
    '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,nurse,dsp}'
  ))
);

create policy appointment_consultations_update on public.appointment_consultations
for update to authenticated
using (
  (select private.has_agency(agency_id))
  and (select private.can_read_individual(agency_id, individual_id))
  and (select private.role_key_in(
    agency_id,
    '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,nurse,dsp}'
  ))
)
with check (
  (select private.has_agency(agency_id))
  and (select private.can_read_individual(agency_id, individual_id))
  and (select private.role_key_in(
    agency_id,
    '{administrator,compliance_admin,house_manager,degreed_professional_manager,program_manager,nurse,dsp}'
  ))
);

grant select, insert, update on public.appointment_consultations to authenticated;
grant all on public.appointment_consultations to service_role;

-- ----------------------------------------------------------------------------
-- Per-agency rules (Operator console · Rules · Health)
-- ----------------------------------------------------------------------------

insert into public.rule_definitions
  (key, category, label, help, value_type, unit, platform_default, min_value, max_value, allowed_values, site_adjustable, default_lock, sort_order)
values
  ('health.consultation_signature', 'health', 'How the provider signs a consultation form', 'Drawn: the provider signs on screen. Typed: their printed name is enough.', 'enum', '', '"drawn"', null, null, '{drawn,typed}', false, 'agency', 10),
  ('health.consultation_require_findings', 'health', 'Require findings before signing a consultation form', 'Off: a form can be signed with only the provider''s name and date.', 'boolean', '', 'true', null, null, '{}', false, 'agency', 20)
on conflict (key) do nothing;
