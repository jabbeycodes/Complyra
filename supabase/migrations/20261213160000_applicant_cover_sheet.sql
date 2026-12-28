-- ============================================================================
-- T263 (Joshua, 2026-12-13): Applicant Cover Sheet + Background Authorization
-- as ONE shared document with three role-scoped sections, filled in order.
--
--   Section 1  HR prefill        rate of pay, work location, schedule,
--                                employment type, start date, hiring manager
--   Section 2  Hiring manager    DPM / House Manager name, interview date,
--                                client-introduction attestation (in-app)
--   Section 3  Candidate         Background Check Disclosure and Authorization
--                                (per-candidate expiring link, drawn signature)
--
-- State machine (stored, and checked by a guard trigger on every write):
--   created -> hr_prefilled -> manager_completed -> candidate_signed -> complete
-- One step at a time; a later section can never be written before the earlier
-- one is locked. HR reopens a locked section with a recorded reason; a reopen
-- unlocks that section and every later one (a signature attests to the whole
-- document, so it is cleared and must be redrawn) and is logged.
--
-- Enforcement is in the database, following the candidate-intake pattern
-- (20261205000517): the tables live in `private` with no grants, and each
-- party reaches the document only through its own SECURITY DEFINER RPC, which
-- writes only that party's columns:
--   public.cover_sheet_manage   HR (private.can_manage_candidates)
--   public.cover_sheet_manager  the hiring manager HR assigned (auth.uid())
--   public.cover_sheet_public   the candidate's link token (anon)
-- private.cover_sheet_guard() backs the RPCs: locked section content cannot
-- change, locks land in order, and the stored state always matches the locks.
--
-- The one exception to locking is the start date: HR coordinates orientation
-- after this sheet, so it stays HR-editable in every state. It is outside the
-- signature seal for the same reason.
--
-- Sensitive data: the full SSN, date of birth and driver's license number are
-- encrypted at rest (pgp_sym_encrypt with a per-sheet Vault key, as candidate
-- uploads are). They are never returned by any RPC: HR sees the SSN and the
-- license number masked to their last 4, and the date of birth masked. The
-- SSN's last 4 is stored as a derived value for the T262 clock credential
-- (private.staff_ssn_last4). Audit rows and event rows never carry them.
--
-- Completion: the candidate's signature completes the document. It is filed to
-- the candidate record (candidate_id) and follows the candidate onto the staff
-- record on hire (employee_id is stamped when the application is hired, so it
-- survives the candidate-intake retention sweep). The New Hire Binder's
-- "Background authorization" item resolves to it (cover_sheet_for_staff and
-- private.employee_onboarding_items), and the FCSR screening clock starts on
-- the signature date (fcsr_clock_started_on). HR is notified through
-- public.notifications the moment it reaches complete.
--
-- Idempotent where it can be: tables "if not exists", functions "create or
-- replace", triggers dropped before they are created.
-- ============================================================================

create extension if not exists supabase_vault with schema vault;

create table if not exists private.applicant_cover_sheets (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies on delete cascade,
  -- The candidate record the sheet is filed to. Set null (not cascaded) so a
  -- hired candidate's sheet survives the candidate-intake retention sweep; an
  -- unhired candidate's sheet is removed with the record (trigger below).
  candidate_id uuid unique references private.candidate_intake_links on delete set null,
  -- Stamped when the candidate is hired: the sheet follows them onto the staff record.
  employee_id uuid references public.profiles on delete set null,
  state text not null default 'created'
    check (state in ('created', 'hr_prefilled', 'manager_completed', 'candidate_signed', 'complete')),

  -- Section 1: HR prefill.
  rate_of_pay numeric(10, 2) check (rate_of_pay is null or (rate_of_pay > 0 and rate_of_pay < 100000)),
  work_location text check (work_location is null or length(work_location) between 1 and 200),
  schedule_details text check (schedule_details is null or length(schedule_details) between 1 and 500),
  employment_type text check (employment_type is null or employment_type in
    ('full_time', 'part_time', 'lsp', 'host_home_relief', 'wp', 'prn')),
  start_date date,
  manager_id uuid references public.profiles on delete set null,
  section1_locked_at timestamptz,
  section1_locked_by uuid references public.profiles on delete set null,

  -- Section 2: hiring manager.
  hiring_manager_name text check (hiring_manager_name is null or length(hiring_manager_name) between 1 and 200),
  interview_date date,
  met_individuals_at text check (met_individuals_at is null or length(met_individuals_at) between 1 and 200),
  met_individuals_on date,
  section2_locked_at timestamptz,
  section2_locked_by uuid references public.profiles on delete set null,

  -- Section 3: candidate (Background Check Disclosure and Authorization).
  legal_last_name text check (legal_last_name is null or length(legal_last_name) between 1 and 100),
  legal_first_name text check (legal_first_name is null or length(legal_first_name) between 1 and 100),
  legal_middle_name text check (legal_middle_name is null or length(legal_middle_name) between 1 and 100),
  other_names text check (other_names is null or length(other_names) between 1 and 300),
  address_line text check (address_line is null or length(address_line) between 1 and 300),
  city_state_zip text check (city_state_zip is null or length(city_state_zip) between 1 and 200),
  dl_state text check (dl_state is null or dl_state ~ '^[A-Z]{2}$'),
  secret_key_id uuid,
  ssn_ciphertext bytea,
  ssn_last4 text check (ssn_last4 is null or ssn_last4 ~ '^[0-9]{4}$'),
  dob_ciphertext bytea,
  dl_number_ciphertext bytea,
  dl_number_last4 text check (dl_number_last4 is null or dl_number_last4 ~ '^[A-Z0-9]{1,4}$'),
  signature_png text check (signature_png is null or length(signature_png) <= 400000),
  signed_at timestamptz,
  signed_on date,
  signer_ip text check (signer_ip is null or length(signer_ip) <= 100),
  signer_user_agent text check (signer_user_agent is null or length(signer_user_agent) <= 500),
  disclosure_version text,
  disclosure_text jsonb,
  signature_hash text check (signature_hash is null or signature_hash ~ '^[0-9a-f]{64}$'),

  -- The candidate's link (per-candidate, expiring, revocable, single use).
  token_hash bytea unique,
  link_sent_at timestamptz,
  link_expires_at timestamptz,
  link_revoked_at timestamptz,
  link_opened_at timestamptz,

  completed_at timestamptz,
  fcsr_clock_started_on date,
  created_by uuid references public.profiles on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists applicant_cover_sheets_agency_idx
  on private.applicant_cover_sheets (agency_id, state);
create index if not exists applicant_cover_sheets_employee_idx
  on private.applicant_cover_sheets (employee_id) where employee_id is not null;
create index if not exists applicant_cover_sheets_manager_idx
  on private.applicant_cover_sheets (manager_id) where manager_id is not null;

-- Every transition, save, reopen and link action. Never holds SSN, DOB or
-- license values: metadata carries field names and dates only.
create table if not exists private.applicant_cover_sheet_events (
  id uuid primary key default gen_random_uuid(),
  -- Order of record: several events can share one transaction's now().
  seq bigint generated always as identity,
  sheet_id uuid not null references private.applicant_cover_sheets on delete cascade,
  agency_id uuid not null references public.agencies on delete cascade,
  event text not null check (event in ('created', 'section1_saved', 'section1_submitted', 'section2_saved',
    'section2_submitted', 'candidate_signed', 'completed', 'reopened', 'start_date_changed',
    'manager_assigned', 'link_issued', 'link_revoked', 'link_opened')),
  section smallint check (section is null or section between 1 and 3),
  reason text check (reason is null or length(reason) between 1 and 1000),
  actor_id uuid references public.profiles on delete set null,
  -- 'candidate_link' when the candidate acted through their link.
  actor_kind text not null default 'user' check (actor_kind in ('user', 'candidate_link')),
  from_state text,
  to_state text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default clock_timestamp(),
  check (event <> 'reopened' or (reason is not null and section is not null))
);

create index if not exists applicant_cover_sheet_events_sheet_idx
  on private.applicant_cover_sheet_events (sheet_id, seq);

revoke all on private.applicant_cover_sheets, private.applicant_cover_sheet_events
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- The disclosure (paper: "Background Check Disclosure and Authorization Form",
-- Last Updated 05/03/22). Rendered in full above the signature and stored with
-- the signature, so the signed copy always shows the words that were signed.
-- The paper names LifePath of Mid-Missouri, LLC; the platform names the
-- agency the candidate is applying to.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_disclosure(p_agency_name text)
returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'version', '2022-05-03',
    'versionLabel', 'Last Updated: 05/03/22',
    'title', 'Background Check Disclosure and Authorization Form',
    'paragraphs', jsonb_build_array(
      'The facts set forth in my application for employment are true and complete. I understand that if employed, any false statement on my application may result in my dismissal. I further understand that my application for employment and background authorization form is not intended to be a contract of employment. I understand that my employment is "at will" and can be terminated with or without notice at any time, for any reason, or for no reason. I understand there is a 90-day probationary period for all employees, which may be extended at the employer''s discretion.',
      'In the interest of maintaining the safety and security of our clients, employees and property, ' || p_agency_name || ' will order a "consumer report" (a background report) or "investigative consumer report" on you in connection with your employment application, and if you are hired, or if you already work for the Company, may order additional background reports on you for employment purposes. Our background check companies (Family Care Safety Registry (FCSR) and FLEET) will prepare the background report for the Company. The Family Care Safety Registry can be reached by phone at (866) 422-6872 or at their Internet Web site address FCSR-BSEES (mo.gov). The background report may contain information concerning your Criminal Record History.',
      'The types of information that may be ordered include but are not limited to: Social Security number verification; criminal, public, and, as appropriate, driving records checks.',
      'After carefully reading this Background Check Disclosure and Authorization form, I authorize ' || p_agency_name || ' to complete the necessary background checks for employment. I understand that the Company may rely on this authorization to order additional background reports, including investigative consumer reports, during my employment without asking me for my authorization again as allowed by law.',
      'If any information has recently been updated, i.e. Name or address changes, etc. Please ensure you update the FCSR (866) 422-6872 immediately, as to not delay processing your background. We cannot process the applicant without the information below.'
    )
  );
$$;

-- ----------------------------------------------------------------------------
-- Helpers.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_state_rank(p_state text)
returns integer
language sql immutable set search_path = '' as $$
  select case p_state when 'created' then 0 when 'hr_prefilled' then 1 when 'manager_completed' then 2
    when 'candidate_signed' then 3 when 'complete' then 4 end;
$$;

-- The state the locks imply. The guard holds the stored state to it.
create or replace function private.cover_sheet_expected_state(s private.applicant_cover_sheets)
returns text
language sql immutable set search_path = '' as $$
  select case
    when s.completed_at is not null then 'complete'
    when s.signed_at is not null then 'candidate_signed'
    when s.section2_locked_at is not null then 'manager_completed'
    when s.section1_locked_at is not null then 'hr_prefilled'
    else 'created' end;
$$;

-- The signed content, built from the STORED row (never from form input):
-- every section except the start date (HR-editable by design) and the
-- signature itself. Protected values enter only as digests of their
-- ciphertext, so the seal covers them without the seal revealing them.
create or replace function private.cover_sheet_payload(s private.applicant_cover_sheets)
returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'sheetId', s.id,
    'section1', jsonb_build_object('rateOfPay', s.rate_of_pay, 'workLocation', s.work_location,
      'scheduleDetails', s.schedule_details, 'employmentType', s.employment_type),
    'section2', jsonb_build_object('hiringManagerName', s.hiring_manager_name, 'interviewDate', s.interview_date,
      'metIndividualsAt', s.met_individuals_at, 'metIndividualsOn', s.met_individuals_on),
    'section3', jsonb_build_object('lastName', s.legal_last_name, 'firstName', s.legal_first_name,
      'middleName', s.legal_middle_name, 'otherNames', s.other_names, 'address', s.address_line,
      'cityStateZip', s.city_state_zip, 'dlState', s.dl_state,
      'ssn', encode(extensions.digest(coalesce(s.ssn_ciphertext, ''::bytea), 'sha256'), 'hex'),
      'dob', encode(extensions.digest(coalesce(s.dob_ciphertext, ''::bytea), 'sha256'), 'hex'),
      'dlNumber', encode(extensions.digest(coalesce(s.dl_number_ciphertext, ''::bytea), 'sha256'), 'hex')),
    'disclosureVersion', s.disclosure_version,
    'disclosure', s.disclosure_text,
    'signedOn', s.signed_on
  );
$$;

create or replace function private.cover_sheet_seal(s private.applicant_cover_sheets)
returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(private.cover_sheet_payload(s)::text || coalesce(s.signature_png, ''), 'sha256'), 'hex');
$$;

revoke all on function private.cover_sheet_disclosure(text) from public, anon, authenticated;
revoke all on function private.cover_sheet_state_rank(text) from public, anon, authenticated;
revoke all on function private.cover_sheet_expected_state(private.applicant_cover_sheets) from public, anon, authenticated;
revoke all on function private.cover_sheet_payload(private.applicant_cover_sheets) from public, anon, authenticated;
revoke all on function private.cover_sheet_seal(private.applicant_cover_sheets) from public, anon, authenticated;

create or replace function private.cover_sheet_log(
  s private.applicant_cover_sheets, p_event text, p_section smallint default null, p_reason text default null,
  p_from text default null, p_metadata jsonb default '{}', p_link boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.applicant_cover_sheet_events (sheet_id, agency_id, event, section, reason, actor_id,
      actor_kind, from_state, to_state, metadata)
    values (s.id, s.agency_id, p_event, p_section, p_reason, case when p_link then null else auth.uid() end,
      case when p_link then 'candidate_link' else 'user' end, p_from, s.state, coalesce(p_metadata, '{}'));
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata, detail)
    values (s.agency_id, case when p_link then null else auth.uid() end, 'cover_sheet.' || p_event,
      'applicant_cover_sheet', s.id,
      jsonb_strip_nulls(jsonb_build_object('candidateId', s.candidate_id, 'section', p_section,
        'fromState', p_from, 'toState', s.state, 'actor', case when p_link then 'candidate_link' end)),
      case p_event
        when 'created' then 'Applicant cover sheet started.'
        when 'section1_saved' then 'Cover sheet Section 1 (HR prefill) saved.'
        when 'section1_submitted' then 'Cover sheet Section 1 (HR prefill) submitted and locked.'
        when 'section2_saved' then 'Cover sheet Section 2 (hiring manager) saved.'
        when 'section2_submitted' then 'Cover sheet Section 2 (hiring manager) submitted and locked.'
        when 'candidate_signed' then 'Candidate signed the background check authorization.'
        when 'completed' then 'Applicant cover sheet complete and filed to the candidate record.'
        when 'reopened' then 'Cover sheet Section ' || p_section || ' reopened by HR: ' || p_reason
        when 'start_date_changed' then 'Cover sheet start date changed.'
        when 'manager_assigned' then 'Cover sheet hiring manager assigned.'
        when 'link_issued' then 'Cover sheet signing link issued to the candidate.'
        when 'link_revoked' then 'Cover sheet signing link revoked.'
        when 'link_opened' then 'Candidate opened the cover sheet signing link.'
        else 'Cover sheet updated.' end);
end;
$$;
revoke all on function private.cover_sheet_log(private.applicant_cover_sheets, text, smallint, text, text, jsonb, boolean)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- The guard: data-layer section enforcement behind the RPCs.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_guard()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.state <> 'created' or new.section1_locked_at is not null or new.section2_locked_at is not null
      or new.signed_at is not null or new.completed_at is not null then
      raise exception 'A cover sheet starts at Created.';
    end if;
    return new;
  end if;

  -- Locks land in order: no later section before the earlier one.
  if (new.section2_locked_at is not null and new.section1_locked_at is null)
    or (new.signed_at is not null and new.section2_locked_at is null)
    or (new.completed_at is not null and new.signed_at is null) then
    raise exception 'Cover sheet sections are completed in order.';
  end if;

  -- A locked section's content cannot change while it stays locked. The start
  -- date is the deliberate exception (HR-editable throughout).
  if old.section1_locked_at is not null and new.section1_locked_at is not null and (
      new.rate_of_pay is distinct from old.rate_of_pay or new.work_location is distinct from old.work_location
      or new.schedule_details is distinct from old.schedule_details
      or new.employment_type is distinct from old.employment_type
      or new.manager_id is distinct from old.manager_id) then
    raise exception 'Section 1 is locked. HR must reopen it with a reason before it can change.';
  end if;
  if old.section2_locked_at is not null and new.section2_locked_at is not null and (
      new.hiring_manager_name is distinct from old.hiring_manager_name
      or new.interview_date is distinct from old.interview_date
      or new.met_individuals_at is distinct from old.met_individuals_at
      or new.met_individuals_on is distinct from old.met_individuals_on) then
    raise exception 'Section 2 is locked. HR must reopen it with a reason before it can change.';
  end if;
  if old.signed_at is not null and new.signed_at is not null and (
      new.legal_last_name is distinct from old.legal_last_name
      or new.legal_first_name is distinct from old.legal_first_name
      or new.legal_middle_name is distinct from old.legal_middle_name
      or new.other_names is distinct from old.other_names
      or new.address_line is distinct from old.address_line
      or new.city_state_zip is distinct from old.city_state_zip
      or new.dl_state is distinct from old.dl_state
      or new.ssn_ciphertext is distinct from old.ssn_ciphertext
      or new.dob_ciphertext is distinct from old.dob_ciphertext
      or new.dl_number_ciphertext is distinct from old.dl_number_ciphertext
      or new.signature_png is distinct from old.signature_png
      or new.signed_at is distinct from old.signed_at
      or new.signature_hash is distinct from old.signature_hash) then
    raise exception 'Section 3 is signed and locked. HR must reopen it with a reason before it can change.';
  end if;

  -- The stored state always matches the locks, and moves forward one step at a time.
  if new.state is distinct from private.cover_sheet_expected_state(new) then
    raise exception 'Cover sheet state does not match its sections.';
  end if;
  if private.cover_sheet_state_rank(new.state) > private.cover_sheet_state_rank(old.state) + 1 then
    raise exception 'Cover sheet steps cannot be skipped.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists cover_sheet_guard on private.applicant_cover_sheets;
create trigger cover_sheet_guard before insert or update on private.applicant_cover_sheets
  for each row execute function private.cover_sheet_guard();

create or replace function private.cover_sheet_events_immutable()
returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Cover sheet events cannot be changed.';
end;
$$;

drop trigger if exists cover_sheet_events_immutable on private.applicant_cover_sheet_events;
create trigger cover_sheet_events_immutable before update on private.applicant_cover_sheet_events
  for each row execute function private.cover_sheet_events_immutable();

-- The per-sheet key goes with the sheet.
create or replace function private.delete_cover_sheet_key()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.secret_key_id is not null then
    delete from vault.secrets where id = old.secret_key_id;
  end if;
  return old;
end;
$$;

drop trigger if exists delete_cover_sheet_key on private.applicant_cover_sheets;
create trigger delete_cover_sheet_key after delete on private.applicant_cover_sheets
  for each row execute function private.delete_cover_sheet_key();

-- An unhired candidate's sheet is removed with the candidate record (the
-- retention sweep or a deletion); a hired candidate's sheet stays on the staff
-- record and only loses its candidate pointer (FK on delete set null).
create or replace function private.cover_sheet_candidate_removed()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.applicant_cover_sheets where candidate_id = old.id and employee_id is null;
  return old;
end;
$$;

drop trigger if exists cover_sheet_candidate_removed on private.candidate_intake_links;
create trigger cover_sheet_candidate_removed before delete on private.candidate_intake_links
  for each row execute function private.cover_sheet_candidate_removed();

-- Hire conversion: the sheet follows the candidate onto the staff record.
create or replace function private.cover_sheet_follow_hire()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.employee_id is not null and new.employee_id is distinct from old.employee_id then
    update private.applicant_cover_sheets set employee_id = new.employee_id where candidate_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists cover_sheet_follow_hire on private.candidate_applications;
create trigger cover_sheet_follow_hire after update of employee_id on private.candidate_applications
  for each row execute function private.cover_sheet_follow_hire();

-- ----------------------------------------------------------------------------
-- Views of the document, one per audience. Every party sees the whole
-- document; protected values are masked for HR and withheld from everyone else.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_view(s private.applicant_cover_sheets, p_audience text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  candidate_name text;
  candidate_position text;
  agency_name text;
  manager_name text;
  hr boolean := p_audience = 'hr';
  section3 jsonb;
begin
  select coalesce(a.answers->>'name', l.invited_name), coalesce(a.answers->>'position', l.invited_position)
    into candidate_name, candidate_position
    from private.candidate_intake_links l left join private.candidate_applications a on a.id = l.id
    where l.id = s.candidate_id;
  if candidate_name is null and s.employee_id is not null then
    select full_name into candidate_name from public.profiles where id = s.employee_id;
  end if;
  select name into agency_name from public.agencies where id = s.agency_id;
  select full_name into manager_name from public.profiles where id = s.manager_id;

  section3 := jsonb_build_object(
    'lastName', s.legal_last_name, 'firstName', s.legal_first_name, 'middleName', s.legal_middle_name,
    'otherNames', s.other_names,
    'signed', s.signed_at is not null, 'signedOn', s.signed_on,
    'locked', s.signed_at is not null);
  if p_audience in ('hr', 'candidate') then
    section3 := section3 || jsonb_build_object('address', s.address_line, 'cityStateZip', s.city_state_zip,
      'dlState', s.dl_state);
  end if;
  if hr then
    section3 := section3 || jsonb_build_object(
      'ssnMasked', case when s.ssn_last4 is not null then '•••-••-' || s.ssn_last4 end,
      'ssnLast4', s.ssn_last4,
      'dobMasked', case when s.dob_ciphertext is not null then '••/••/••••' end,
      'dlNumberMasked', case when s.dl_number_last4 is not null then '••••' || s.dl_number_last4 end,
      'signaturePng', s.signature_png,
      'signedAt', s.signed_at,
      'sealValid', case when s.signed_at is not null then s.signature_hash = private.cover_sheet_seal(s) end,
      'signatureHash', s.signature_hash);
  elsif p_audience = 'candidate' then
    -- The candidate never gets their own values back: only whether one is on file.
    section3 := section3 || jsonb_build_object('ssnOnFile', s.ssn_ciphertext is not null,
      'dobOnFile', s.dob_ciphertext is not null, 'dlNumberOnFile', s.dl_number_ciphertext is not null);
  else
    section3 := section3 || jsonb_build_object('protected', true);
  end if;

  return jsonb_build_object(
    'id', s.id,
    'candidateId', s.candidate_id,
    'employeeId', case when hr then s.employee_id end,
    'agencyName', agency_name,
    'candidateName', candidate_name,
    'position', candidate_position,
    'state', s.state,
    'section1', jsonb_build_object('rateOfPay', s.rate_of_pay, 'workLocation', s.work_location,
      'scheduleDetails', s.schedule_details, 'employmentType', s.employment_type,
      'startDate', s.start_date, 'managerId', case when hr then s.manager_id end, 'managerName', manager_name,
      'locked', s.section1_locked_at is not null, 'lockedAt', s.section1_locked_at),
    'section2', jsonb_build_object('hiringManagerName', s.hiring_manager_name, 'interviewDate', s.interview_date,
      'metIndividualsAt', s.met_individuals_at, 'metIndividualsOn', s.met_individuals_on,
      'locked', s.section2_locked_at is not null, 'lockedAt', s.section2_locked_at),
    'section3', section3,
    'disclosure', coalesce(s.disclosure_text, private.cover_sheet_disclosure(coalesce(agency_name, 'the agency'))),
    'completedAt', s.completed_at,
    'fcsrClockStartedOn', s.fcsr_clock_started_on,
    'link', case when hr then jsonb_build_object('sentAt', s.link_sent_at, 'expiresAt', s.link_expires_at,
      'revokedAt', s.link_revoked_at, 'openedAt', s.link_opened_at,
      'live', s.token_hash is not null and s.link_revoked_at is null and s.link_expires_at > clock_timestamp()) end,
    'events', case when hr then coalesce((
      select jsonb_agg(jsonb_build_object('event', e.event, 'section', e.section, 'reason', e.reason,
          'actorName', case when e.actor_kind = 'candidate_link' then 'Candidate (signing link)'
            else coalesce(p.full_name, 'Platform user') end,
          'fromState', e.from_state, 'toState', e.to_state, 'metadata', e.metadata, 'at', e.created_at)
        order by e.seq)
      from private.applicant_cover_sheet_events e left join public.profiles p on p.id = e.actor_id
      where e.sheet_id = s.id), '[]') end,
    'updatedAt', s.updated_at
  );
end;
$$;
revoke all on function private.cover_sheet_view(private.applicant_cover_sheets, text) from public, anon, authenticated;

-- Section 1 validation. p_complete: every field must be present (submit).
create or replace function private.cover_sheet_apply_section1(
  s private.applicant_cover_sheets, p jsonb, p_complete boolean
) returns private.applicant_cover_sheets
language plpgsql security definer set search_path = '' as $$
declare
  k text;
  rate numeric;
begin
  for k in select jsonb_object_keys(p) loop
    if k not in ('rateOfPay', 'workLocation', 'scheduleDetails', 'employmentType', 'startDate', 'managerId') then
      raise exception 'Only Section 1 can be changed here.' using errcode = '42501';
    end if;
  end loop;
  if p ? 'rateOfPay' then
    begin
      rate := nullif(btrim(p->>'rateOfPay'), '')::numeric;
    exception when others then
      raise exception 'Enter the rate of pay as a dollar amount.';
    end;
    if rate is not null and (rate <= 0 or rate >= 100000 or rate <> round(rate, 2)) then
      raise exception 'Enter the rate of pay as a dollar amount.';
    end if;
    s.rate_of_pay := rate;
  end if;
  if p ? 'workLocation' then
    s.work_location := nullif(btrim(p->>'workLocation'), '');
    if length(s.work_location) > 200 then raise exception 'Keep the work location to 200 characters.'; end if;
  end if;
  if p ? 'scheduleDetails' then
    s.schedule_details := nullif(btrim(p->>'scheduleDetails'), '');
    if length(s.schedule_details) > 500 then raise exception 'Keep the schedule details to 500 characters.'; end if;
  end if;
  if p ? 'employmentType' then
    s.employment_type := nullif(p->>'employmentType', '');
    if s.employment_type is not null and s.employment_type not in
      ('full_time', 'part_time', 'lsp', 'host_home_relief', 'wp', 'prn') then
      raise exception 'Choose an employment type.';
    end if;
  end if;
  if p ? 'startDate' then
    begin
      s.start_date := nullif(p->>'startDate', '')::date;
    exception when others then
      raise exception 'Enter a valid start date.';
    end;
  end if;
  if p ? 'managerId' then
    begin
      s.manager_id := nullif(p->>'managerId', '')::uuid;
    exception when others then
      raise exception 'Choose the hiring manager.';
    end;
    if s.manager_id is not null and not exists (
      select 1 from public.memberships m join public.profiles pr on pr.id = m.user_id and pr.active
      where m.agency_id = s.agency_id and m.user_id = s.manager_id
        and coalesce(m.role_key, m.role::text) in ('house_manager', 'program_manager', 'administrator')
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)) then
      raise exception 'Choose an active house manager or program manager in this agency.';
    end if;
  end if;
  if p_complete and (s.rate_of_pay is null or s.work_location is null or s.schedule_details is null
      or s.employment_type is null or s.start_date is null or s.manager_id is null) then
    raise exception 'Complete the rate of pay, work location, schedule, employment type, start date, and hiring manager.';
  end if;
  return s;
end;
$$;
revoke all on function private.cover_sheet_apply_section1(private.applicant_cover_sheets, jsonb, boolean)
  from public, anon, authenticated;

create or replace function private.cover_sheet_apply_section2(
  s private.applicant_cover_sheets, p jsonb, p_complete boolean
) returns private.applicant_cover_sheets
language plpgsql security definer set search_path = '' as $$
declare
  k text;
  today date := (now() at time zone 'America/Chicago')::date;
begin
  for k in select jsonb_object_keys(p) loop
    if k not in ('hiringManagerName', 'interviewDate', 'metIndividualsAt', 'metIndividualsOn') then
      raise exception 'Only Section 2 can be changed here.' using errcode = '42501';
    end if;
  end loop;
  if p ? 'hiringManagerName' then
    s.hiring_manager_name := nullif(btrim(p->>'hiringManagerName'), '');
    if length(s.hiring_manager_name) > 200 then raise exception 'Keep the name to 200 characters.'; end if;
  end if;
  if p ? 'metIndividualsAt' then
    s.met_individuals_at := nullif(btrim(p->>'metIndividualsAt'), '');
    if length(s.met_individuals_at) > 200 then raise exception 'Keep the location to 200 characters.'; end if;
  end if;
  begin
    if p ? 'interviewDate' then s.interview_date := nullif(p->>'interviewDate', '')::date; end if;
    if p ? 'metIndividualsOn' then s.met_individuals_on := nullif(p->>'metIndividualsOn', '')::date; end if;
  exception when others then
    raise exception 'Enter valid dates.';
  end;
  if s.interview_date > today or s.met_individuals_on > today then
    raise exception 'The interview and the introduction cannot be in the future.';
  end if;
  if p_complete and (s.hiring_manager_name is null or s.interview_date is null
      or s.met_individuals_at is null or s.met_individuals_on is null) then
    raise exception 'Complete the hiring manager name, interview date, and where and when the applicant met the individuals supported.';
  end if;
  return s;
end;
$$;
revoke all on function private.cover_sheet_apply_section2(private.applicant_cover_sheets, jsonb, boolean)
  from public, anon, authenticated;

-- Writes the RPC-built row back. Only the columns a party may touch are
-- assigned by the caller; the guard re-checks locks and order.
create or replace function private.cover_sheet_store(s private.applicant_cover_sheets)
returns private.applicant_cover_sheets
language plpgsql security definer set search_path = '' as $$
declare
  saved private.applicant_cover_sheets;
begin
  update private.applicant_cover_sheets set
    employee_id = s.employee_id, state = s.state,
    rate_of_pay = s.rate_of_pay, work_location = s.work_location, schedule_details = s.schedule_details,
    employment_type = s.employment_type, start_date = s.start_date, manager_id = s.manager_id,
    section1_locked_at = s.section1_locked_at, section1_locked_by = s.section1_locked_by,
    hiring_manager_name = s.hiring_manager_name, interview_date = s.interview_date,
    met_individuals_at = s.met_individuals_at, met_individuals_on = s.met_individuals_on,
    section2_locked_at = s.section2_locked_at, section2_locked_by = s.section2_locked_by,
    legal_last_name = s.legal_last_name, legal_first_name = s.legal_first_name,
    legal_middle_name = s.legal_middle_name, other_names = s.other_names, address_line = s.address_line,
    city_state_zip = s.city_state_zip, dl_state = s.dl_state, secret_key_id = s.secret_key_id,
    ssn_ciphertext = s.ssn_ciphertext, ssn_last4 = s.ssn_last4, dob_ciphertext = s.dob_ciphertext,
    dl_number_ciphertext = s.dl_number_ciphertext, dl_number_last4 = s.dl_number_last4,
    signature_png = s.signature_png, signed_at = s.signed_at, signed_on = s.signed_on,
    signer_ip = s.signer_ip, signer_user_agent = s.signer_user_agent,
    disclosure_version = s.disclosure_version, disclosure_text = s.disclosure_text,
    signature_hash = s.signature_hash, token_hash = s.token_hash, link_sent_at = s.link_sent_at,
    link_expires_at = s.link_expires_at, link_revoked_at = s.link_revoked_at, link_opened_at = s.link_opened_at,
    completed_at = s.completed_at, fcsr_clock_started_on = s.fcsr_clock_started_on
  where id = s.id
  returning * into saved;
  return saved;
end;
$$;
revoke all on function private.cover_sheet_store(private.applicant_cover_sheets) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- HR: create, prefill (Section 1), start date, reopen, link, track.
-- ----------------------------------------------------------------------------

create or replace function public.cover_sheet_manage(
  p_agency uuid, p_action text, p_id uuid default null, p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.applicant_cover_sheets;
  link private.candidate_intake_links;
  application private.candidate_applications;
  previous text;
  token text;
  days integer;
  section smallint;
  reason text;
  new_start date;
  old_start date;
  old_manager uuid;
  payload jsonb := coalesce(p_payload, '{}');
begin
  if not private.can_manage_candidates(p_agency) then
    raise exception 'Cover sheets are unavailable.' using errcode = '42501';
  end if;

  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'candidateId', c.candidate_id, 'employeeId', c.employee_id,
        'candidateName', coalesce(a.answers->>'name', l.invited_name, ep.full_name),
        'position', coalesce(a.answers->>'position', l.invited_position),
        'state', c.state, 'managerName', mp.full_name, 'startDate', c.start_date,
        'employmentType', c.employment_type,
        'linkLive', c.token_hash is not null and c.link_revoked_at is null and c.link_expires_at > clock_timestamp(),
        'linkExpiresAt', c.link_expires_at, 'signedOn', c.signed_on, 'completedAt', c.completed_at,
        'fcsrClockStartedOn', c.fcsr_clock_started_on, 'updatedAt', c.updated_at)
        order by (c.state = 'complete'), c.updated_at desc)
      from private.applicant_cover_sheets c
      left join private.candidate_intake_links l on l.id = c.candidate_id
      left join private.candidate_applications a on a.id = c.candidate_id
      left join public.profiles mp on mp.id = c.manager_id
      left join public.profiles ep on ep.id = c.employee_id
      where c.agency_id = p_agency
    ), '[]');
  end if;

  if p_action = 'managers' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.full_name,
          'roleKey', coalesce(m.role_key, m.role::text)) order by pr.full_name)
      from public.memberships m join public.profiles pr on pr.id = m.user_id and pr.active
      where m.agency_id = p_agency
        and coalesce(m.role_key, m.role::text) in ('house_manager', 'program_manager', 'administrator')
        and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
    ), '[]');
  end if;

  if p_action = 'create' then
    -- From the candidate record, once the candidate is selected after interview.
    begin
      select * into link from private.candidate_intake_links
        where id = (payload->>'candidateId')::uuid and agency_id = p_agency for update;
    exception when others then
      raise exception 'Candidate record unavailable.';
    end;
    if link.id is null or link.invited_name is null or link.application_id is not null then
      raise exception 'Start a cover sheet from a post-interview candidate record.';
    end if;
    select * into application from private.candidate_applications where id = link.id;
    if application.status in ('rejected', 'withdrawn') then
      raise exception 'This candidate is no longer selected.';
    end if;
    if exists (select 1 from private.applicant_cover_sheets where candidate_id = link.id) then
      raise exception 'This candidate already has a cover sheet.';
    end if;
    insert into private.applicant_cover_sheets (agency_id, candidate_id, employee_id, created_by)
      values (p_agency, link.id, application.employee_id, auth.uid())
      returning * into s;
    perform private.cover_sheet_log(s, 'created');
    return private.cover_sheet_view(s, 'hr');
  end if;

  select * into s from private.applicant_cover_sheets where id = p_id and agency_id = p_agency for update;
  if not found then raise exception 'Cover sheet unavailable.'; end if;
  previous := s.state;

  if p_action = 'detail' then
    return private.cover_sheet_view(s, 'hr');

  elsif p_action in ('save_section1', 'submit_section1') then
    if s.section1_locked_at is not null then
      raise exception 'Section 1 is locked. Reopen it with a reason to change it.';
    end if;
    if s.state <> 'created' then
      raise exception 'Section 1 can only be completed while the cover sheet is at Created.';
    end if;
    old_manager := s.manager_id;
    s := private.cover_sheet_apply_section1(s, payload, p_action = 'submit_section1');
    if p_action = 'submit_section1' then
      s.section1_locked_at := now();
      s.section1_locked_by := auth.uid();
      s.state := 'hr_prefilled';
    end if;
    s := private.cover_sheet_store(s);
    if s.manager_id is distinct from old_manager and s.manager_id is not null then
      perform private.cover_sheet_log(s, 'manager_assigned', 1::smallint, null, previous);
    end if;
    if p_action = 'submit_section1' then
      perform private.cover_sheet_log(s, 'section1_submitted', 1::smallint, null, previous);
      insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
        values (s.agency_id, s.manager_id, 'cover_sheet.manager_requested', 'Cover sheet ready for your section',
          'An applicant cover sheet is waiting for your hiring-manager section.', '/hub/cover-sheets',
          'applicant_cover_sheet', s.id::text);
    else
      perform private.cover_sheet_log(s, 'section1_saved', 1::smallint, null, previous,
        jsonb_build_object('fields', (select jsonb_agg(f.k order by f.k) from jsonb_object_keys(payload) as f(k))));
    end if;

  elsif p_action = 'set_start_date' then
    -- The exception to locking: HR sets the start date in every state.
    begin
      new_start := nullif(payload->>'startDate', '')::date;
    exception when others then
      raise exception 'Enter a valid start date.';
    end;
    if new_start is null then raise exception 'Enter a valid start date.'; end if;
    old_start := s.start_date;
    s.start_date := new_start;
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, 'start_date_changed', 1::smallint, null, previous,
      jsonb_build_object('from', old_start, 'to', new_start));

  elsif p_action = 'reopen' then
    section := case payload->>'section' when '1' then 1 when '2' then 2 when '3' then 3 end;
    reason := nullif(btrim(payload->>'reason'), '');
    if section is null then raise exception 'Choose the section to reopen.'; end if;
    if reason is null or length(reason) > 1000 then
      raise exception 'Enter a reason for reopening (up to 1,000 characters).';
    end if;
    if (section = 1 and s.section1_locked_at is null) or (section = 2 and s.section2_locked_at is null)
      or (section = 3 and s.signed_at is null) then
      raise exception 'That section is not locked.';
    end if;
    -- A reopen unlocks the section and every later one: a signature attests to
    -- the whole document, so it is cleared and must be redrawn.
    s.completed_at := null;
    s.fcsr_clock_started_on := null;
    s.signature_png := null;
    s.signed_at := null;
    s.signed_on := null;
    s.signature_hash := null;
    s.signer_ip := null;
    s.signer_user_agent := null;
    s.disclosure_version := null;
    s.disclosure_text := null;
    if section <= 2 then
      s.section2_locked_at := null;
      s.section2_locked_by := null;
    end if;
    if section = 1 then
      s.section1_locked_at := null;
      s.section1_locked_by := null;
    end if;
    s.state := private.cover_sheet_expected_state(s);
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, 'reopened', section, reason, previous);

  elsif p_action = 'issue_link' then
    if s.signed_at is not null then
      raise exception 'The candidate has signed. Reopen Section 3 to collect a new signature.';
    end if;
    if s.token_hash is not null and s.link_revoked_at is null and s.link_expires_at > clock_timestamp() then
      raise exception 'This candidate already has a live link. Revoke it before sending a new one.';
    end if;
    days := coalesce(nullif(payload->>'days', '')::integer, 7);
    if days not between 1 and 30 then raise exception 'Choose a link validity of 1 to 30 days.'; end if;
    token := encode(extensions.gen_random_bytes(32), 'hex');
    s.token_hash := extensions.digest(token, 'sha256');
    s.link_sent_at := now();
    s.link_expires_at := now() + make_interval(days => days);
    s.link_revoked_at := null;
    s.link_opened_at := null;
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, 'link_issued', 3::smallint, null, previous,
      jsonb_build_object('expiresAt', s.link_expires_at));
    return private.cover_sheet_view(s, 'hr') || jsonb_build_object('token', token);

  elsif p_action = 'revoke_link' then
    if s.token_hash is null or s.link_revoked_at is not null then
      raise exception 'There is no live link to revoke.';
    end if;
    s.link_revoked_at := now();
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, 'link_revoked', 3::smallint, null, previous);

  else
    raise exception 'Cover sheet action unavailable.';
  end if;

  return private.cover_sheet_view(s, 'hr');
end;
$$;

revoke all on function public.cover_sheet_manage(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.cover_sheet_manage(uuid, text, uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- Hiring manager: Section 2, in-app, only on sheets HR assigned to them.
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_is_manager(s private.applicant_cover_sheets)
returns boolean
language sql stable security definer set search_path = '' as $$
  select s.manager_id is not null and s.manager_id = auth.uid() and exists (
    select 1 from public.memberships m join public.profiles pr on pr.id = m.user_id and pr.active
    where m.agency_id = s.agency_id and m.user_id = auth.uid()
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date));
$$;
revoke all on function private.cover_sheet_is_manager(private.applicant_cover_sheets) from public, anon, authenticated;

create or replace function public.cover_sheet_manager(
  p_action text, p_id uuid default null, p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.applicant_cover_sheets;
  previous text;
  payload jsonb := coalesce(p_payload, '{}');
begin
  if auth.uid() is null then
    raise exception 'Cover sheets are unavailable.' using errcode = '42501';
  end if;
  if p_action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id,
          'candidateName', coalesce(a.answers->>'name', l.invited_name),
          'position', coalesce(a.answers->>'position', l.invited_position),
          'state', c.state, 'updatedAt', c.updated_at,
          'yourTurn', c.state = 'hr_prefilled' and c.section2_locked_at is null)
        order by (c.state = 'hr_prefilled') desc, c.updated_at desc)
      from private.applicant_cover_sheets c
      left join private.candidate_intake_links l on l.id = c.candidate_id
      left join private.candidate_applications a on a.id = c.candidate_id
      where private.cover_sheet_is_manager(c)
    ), '[]');
  end if;

  select * into s from private.applicant_cover_sheets where id = p_id for update;
  if not found or not private.cover_sheet_is_manager(s) then
    raise exception 'Cover sheet unavailable.' using errcode = '42501';
  end if;
  previous := s.state;

  if p_action = 'detail' then
    return private.cover_sheet_view(s, 'manager');
  elsif p_action in ('save_section2', 'submit_section2') then
    if s.section2_locked_at is not null then
      raise exception 'Section 2 is locked. HR must reopen it with a reason before it can change.';
    end if;
    if s.state <> 'hr_prefilled' then
      raise exception 'HR must finish Section 1 before the hiring manager section opens.';
    end if;
    s := private.cover_sheet_apply_section2(s, payload, p_action = 'submit_section2');
    if p_action = 'submit_section2' then
      s.section2_locked_at := now();
      s.section2_locked_by := auth.uid();
      s.state := 'manager_completed';
    end if;
    s := private.cover_sheet_store(s);
    perform private.cover_sheet_log(s, case when p_action = 'submit_section2' then 'section2_submitted'
      else 'section2_saved' end, 2::smallint, null, previous);
    return private.cover_sheet_view(s, 'manager');
  end if;
  raise exception 'Cover sheet action unavailable.';
end;
$$;

revoke all on function public.cover_sheet_manager(text, uuid, jsonb) from public, anon;
grant execute on function public.cover_sheet_manager(text, uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------------
-- Candidate: Section 3 through the per-candidate link (D37 link signing).
-- ----------------------------------------------------------------------------

create or replace function private.cover_sheet_valid_ssn(p_digits text)
returns boolean
language sql immutable set search_path = '' as $$
  select p_digits ~ '^[0-9]{9}$'
    and substring(p_digits from 1 for 3) not in ('000', '666')
    and substring(p_digits from 1 for 1) <> '9'
    and substring(p_digits from 4 for 2) <> '00'
    and substring(p_digits from 6 for 4) <> '0000';
$$;
revoke all on function private.cover_sheet_valid_ssn(text) from public, anon, authenticated;

create or replace function public.cover_sheet_public(
  p_token text, p_action text default 'open', p_payload jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.applicant_cover_sheets;
  previous text;
  payload jsonb := coalesce(p_payload, '{}');
  k text;
  secret text;
  ssn text;
  dob date;
  dl text;
  signature text;
  headers jsonb;
  agency_name text;
  today date := (now() at time zone 'America/Chicago')::date;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into s from private.applicant_cover_sheets
    where token_hash = extensions.digest(p_token, 'sha256')
      and link_revoked_at is null and link_expires_at > clock_timestamp() and signed_at is null
    for update;
  if not found then return null; end if;
  previous := s.state;

  if p_action = 'open' then
    if s.link_opened_at is null then
      s.link_opened_at := now();
      s := private.cover_sheet_store(s);
      perform private.cover_sheet_log(s, 'link_opened', 3::smallint, null, previous, '{}', true);
    end if;
    return private.cover_sheet_view(s, 'candidate')
      || jsonb_build_object('canSign', s.state = 'manager_completed');
  end if;

  if p_action <> 'sign' then
    raise exception 'Cover sheet action unavailable.';
  end if;

  -- The link writes Section 3 and nothing else.
  for k in select jsonb_object_keys(payload) loop
    if k not in ('lastName', 'firstName', 'middleName', 'otherNames', 'address', 'cityStateZip', 'ssn',
        'dlState', 'dlNumber', 'dob', 'signature', 'accepted') then
      raise exception 'Only Section 3 can be completed from this link.' using errcode = '42501';
    end if;
    if k <> 'accepted' and jsonb_typeof(payload->k) not in ('string', 'null') then
      raise exception 'Enter valid values.';
    end if;
  end loop;
  if s.state <> 'manager_completed' then
    raise exception 'This cover sheet is not ready for your signature yet. HR and the hiring manager finish their sections first.';
  end if;
  if payload->'accepted' is distinct from 'true'::jsonb then
    raise exception 'Confirm that you read the disclosure and authorize the background check.';
  end if;

  s.legal_last_name := nullif(btrim(payload->>'lastName'), '');
  s.legal_first_name := nullif(btrim(payload->>'firstName'), '');
  s.legal_middle_name := nullif(btrim(payload->>'middleName'), '');
  s.other_names := nullif(btrim(payload->>'otherNames'), '');
  s.address_line := nullif(btrim(payload->>'address'), '');
  s.city_state_zip := nullif(btrim(payload->>'cityStateZip'), '');
  s.dl_state := upper(nullif(btrim(payload->>'dlState'), ''));
  if s.legal_last_name is null or s.legal_first_name is null or s.address_line is null
    or s.city_state_zip is null or s.dl_state is null then
    raise exception 'Complete your legal name, address, city, state and ZIP, and driver''s license state.';
  end if;
  if length(s.legal_last_name) > 100 or length(s.legal_first_name) > 100 or length(s.legal_middle_name) > 100
    or length(s.other_names) > 300 or length(s.address_line) > 300 or length(s.city_state_zip) > 200 then
    raise exception 'Keep each entry shorter.';
  end if;
  if s.dl_state !~ '^[A-Z]{2}$' then
    raise exception 'Enter the driver''s license state as two letters, for example MO.';
  end if;

  -- Protected values: a blank entry keeps a value already on file (a reopened
  -- Section 3); otherwise the entry is validated and encrypted.
  if s.secret_key_id is not null then
    select decrypted_secret into secret from vault.decrypted_secrets where id = s.secret_key_id;
  end if;
  if secret is null then
    secret := encode(extensions.gen_random_bytes(32), 'hex');
    s.secret_key_id := vault.create_secret(secret);
    s.ssn_ciphertext := null;
    s.dob_ciphertext := null;
    s.dl_number_ciphertext := null;
  end if;
  ssn := regexp_replace(coalesce(payload->>'ssn', ''), '[\s-]', '', 'g');
  if ssn <> '' then
    if not private.cover_sheet_valid_ssn(ssn) then
      raise exception 'Enter your full nine-digit Social Security number.';
    end if;
    s.ssn_ciphertext := extensions.pgp_sym_encrypt(ssn, secret, 'cipher-algo=aes256');
    s.ssn_last4 := right(ssn, 4);
  elsif s.ssn_ciphertext is null then
    raise exception 'Enter your full nine-digit Social Security number.';
  end if;
  if nullif(btrim(payload->>'dob'), '') is not null then
    begin
      dob := (payload->>'dob')::date;
    exception when others then
      raise exception 'Enter your date of birth.';
    end;
    if dob > today - interval '14 years' or dob < today - interval '120 years' then
      raise exception 'Enter your date of birth.';
    end if;
    s.dob_ciphertext := extensions.pgp_sym_encrypt(dob::text, secret, 'cipher-algo=aes256');
  elsif s.dob_ciphertext is null then
    raise exception 'Enter your date of birth.';
  end if;
  dl := upper(regexp_replace(coalesce(payload->>'dlNumber', ''), '[\s-]', '', 'g'));
  if dl <> '' then
    if dl !~ '^[A-Z0-9]{4,20}$' then
      raise exception 'Enter your driver''s license number, including every letter.';
    end if;
    s.dl_number_ciphertext := extensions.pgp_sym_encrypt(dl, secret, 'cipher-algo=aes256');
    s.dl_number_last4 := right(dl, 4);
  elsif s.dl_number_ciphertext is null then
    raise exception 'Enter your driver''s license number, including every letter.';
  end if;

  signature := payload->>'signature';
  if signature is null or length(signature) > 400000
    or signature !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'
    or substring(decode(substring(signature from 23), 'base64') from 1 for 16)
      <> decode('89504e470d0a1a0a0000000d49484452', 'hex') then
    raise exception 'Draw your signature.';
  end if;

  select name into agency_name from public.agencies where id = s.agency_id;
  headers := nullif(current_setting('request.headers', true), '')::jsonb;
  s.signature_png := signature;
  s.signed_at := now();
  s.signed_on := today;
  s.signer_ip := left(split_part(coalesce(headers->>'x-forwarded-for', headers->>'cf-connecting-ip', ''), ',', 1), 100);
  s.signer_ip := nullif(btrim(s.signer_ip), '');
  s.signer_user_agent := nullif(left(coalesce(headers->>'user-agent', ''), 500), '');
  s.disclosure_text := private.cover_sheet_disclosure(coalesce(agency_name, 'the agency'));
  s.disclosure_version := s.disclosure_text->>'version';
  s.signature_hash := private.cover_sheet_seal(s);
  s.state := 'candidate_signed';
  -- The link is single use: signing ends it.
  s.link_revoked_at := now();
  s := private.cover_sheet_store(s);
  perform private.cover_sheet_log(s, 'candidate_signed', 3::smallint, null, previous, '{}', true);

  -- Completion: filed to the candidate record (and the staff record on hire),
  -- the FCSR screening clock starts on the signature date, HR is notified.
  previous := s.state;
  s.completed_at := now();
  s.fcsr_clock_started_on := s.signed_on;
  s.state := 'complete';
  s := private.cover_sheet_store(s);
  perform private.cover_sheet_log(s, 'completed', null, null, previous,
    jsonb_build_object('fcsrClockStartedOn', s.fcsr_clock_started_on), true);
  insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id)
    values (s.agency_id, 'hr', 'cover_sheet.completed', 'Applicant cover sheet complete',
      'A candidate signed the background check authorization. The cover sheet is filed to their candidate record.',
      '/hub/cover-sheets', 'applicant_cover_sheet', s.id::text);
  return jsonb_build_object('signed', true, 'signedOn', s.signed_on);
end;
$$;

revoke all on function public.cover_sheet_public(text, text, jsonb) from public;
grant execute on function public.cover_sheet_public(text, text, jsonb) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Binder resolution + derived values.
-- ----------------------------------------------------------------------------

-- The cover sheet a staff member's "Background authorization" binder item
-- resolves to. Readers: whoever may read that staff member's binder.
-- Non-sensitive summary only.
create or replace function public.cover_sheet_for_staff(p_agency uuid, p_staff uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s private.applicant_cover_sheets;
begin
  if not (private.binder_subject_visible(p_agency, p_staff) or private.can_manage_candidates(p_agency)) then
    raise exception 'Cover sheet unavailable.' using errcode = '42501';
  end if;
  select * into s from private.applicant_cover_sheets
    where agency_id = p_agency and employee_id = p_staff
    order by (state = 'complete') desc, updated_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id', s.id, 'state', s.state, 'signedOn', s.signed_on,
    'completedAt', s.completed_at, 'fcsrClockStartedOn', s.fcsr_clock_started_on);
end;
$$;

revoke all on function public.cover_sheet_for_staff(uuid, uuid) from public, anon;
grant execute on function public.cover_sheet_for_staff(uuid, uuid) to authenticated;

-- T262 clock credential: the SSN's last 4, derived from the completed sheet.
-- Not callable by clients; the clock-credential RPC calls it server-side.
create or replace function private.staff_ssn_last4(p_agency uuid, p_staff uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select s.ssn_last4 from private.applicant_cover_sheets s
  where s.agency_id = p_agency and s.employee_id = p_staff and s.state = 'complete'
  order by s.completed_at desc limit 1;
$$;
revoke all on function private.staff_ssn_last4(uuid, uuid) from public, anon, authenticated;

-- Employee onboarding (20261206090000) re-created unchanged except one line:
-- the binder's "Background authorization" document item is also satisfied by
-- the employee's completed cover sheet (marked T263 below).
create or replace function private.employee_onboarding_items(p_employee uuid)
returns table (key text, label text, satisfied boolean)
language sql stable security definer set search_path = '' as $$
  with person as (
    select a.user_id, a.agency_id, m.role_key, (now() at time zone 'America/Chicago')::date as today
    from private.employee_activations a
    join public.memberships m on m.user_id = a.user_id and m.agency_id = a.agency_id
    where a.user_id = p_employee and a.activated_at is not null
  ), binder_items as (
    select item, b.id as binder_id, p.*
    from person p join public.hr_binders b on b.staff_id = p.user_id and b.agency_id = p.agency_id
    cross join lateral jsonb_array_elements(b.sections) sections(section)
    cross join lateral jsonb_array_elements(section->'items') items(item)
    where item->>'kind' <> 'records' and coalesce((item->>'required')::boolean, true)
  ), evidence as (
    select 'binder:setup' as key, 'Open the new hire binder' as label, false as satisfied
      from person p where not exists (select 1 from public.hr_binders b where b.staff_id = p.user_id and b.agency_id = p.agency_id)
    union all
    select 'binder:' || (i.item->>'key'), i.item->>'label',
      case i.item->>'kind'
        when 'certificate' then exists (
          select 1 from public.staff_certificates c where c.agency_id = i.agency_id and c.user_id = i.user_id
            and c.issued_on <= i.today and c.expires_on >= i.today
            and exists (select 1 from jsonb_array_elements_text(i.item->'matchKeys') k
              where private.onboarding_evidence_matches(k, c.cert_name))
        )
        when 'training' then private.med_admin_cleared(i.agency_id, i.user_id)
        when 'acknowledgment' then exists (
          select 1 from public.hr_document_acks a join public.hr_documents d on d.id = a.doc_id
            where d.agency_id = i.agency_id and a.staff_id = i.user_id and d.active
            and exists (select 1 from jsonb_array_elements_text(i.item->'matchKeys') k
              where private.onboarding_evidence_matches(k, d.title))
        )
        when 'document' then exists (
          select 1 from public.hr_binder_documents d where d.binder_id = i.binder_id
            and d.item_key = i.item->>'key' and d.status = 'verified'
        ) or (
          -- T263: the completed cover sheet is the background authorization of record.
          i.item->>'key' = 'background-authorization' and exists (
            select 1 from private.applicant_cover_sheets s
            where s.agency_id = i.agency_id and s.employee_id = i.user_id and s.state = 'complete')
        )
        when 'profile' then exists (
          select 1 from public.hr_emergency_contacts e where e.agency_id = i.agency_id and e.staff_id = i.user_id
        )
        else false
      end
    from binder_items i
    union all
    select 'readiness:' || r.id::text, r.label,
      case r.kind
        when 'certificate' then exists (
          select 1 from public.staff_certificates c where c.agency_id = p.agency_id and c.user_id = p.user_id
            and c.issued_on <= p.today and c.expires_on > p.today
            and private.onboarding_evidence_matches(r.key, c.cert_name)
        )
        when 'training' then exists (
          select 1 from public.training_requirements t
          join public.training_signoffs s on s.requirement_id = t.id and not s.na
          where t.agency_id = p.agency_id and t.user_id = p.user_id and t.status <> 'waived_na'
            and private.training_line_initialed(t.id)
            and coalesce(s.next_due_on, s.signed_on + r.due_every_days, 'infinity'::date) > p.today
            and private.onboarding_evidence_matches(r.key, t.topic_id)
        )
        else exists (
          select 1 from public.hr_document_acks a join public.hr_documents d on d.id = a.doc_id
          where d.agency_id = p.agency_id and d.active and a.staff_id = p.user_id
            and coalesce((a.acked_at at time zone 'America/Chicago')::date + r.due_every_days, 'infinity'::date) > p.today
            and private.onboarding_evidence_matches(r.key, d.title)
        )
      end
    from person p join public.hr_readiness_requirements r on r.agency_id = p.agency_id and r.active
      and (cardinality(r.required_role_keys) = 0 or p.role_key = any(r.required_role_keys))
    union all
    select 'document:' || d.id::text, d.title, exists (
      select 1 from public.hr_document_acks a where a.doc_id = d.id and a.staff_id = p.user_id
    ) from person p join public.hr_documents d on d.agency_id = p.agency_id and d.active and (d.requires_ack or exists (
      select 1 from private.employee_onboarding_documents x where x.user_id = p.user_id and x.document_id = d.id
    ))
    union all
    select 'hire_document:' || f.key,
      case f.key when 'i9_documents' then 'Form I-9 documents'
        when 'identity_document' then 'Government identification'
        when 'social_security_document' then 'Social Security documentation'
        when 'drivers_license' then 'Driver’s license (only for roles that drive)'
        when 'resume' then 'Résumé'
        when 'education_certificate' then 'Education certificate'
        when 'cpr_certificate' then 'CPR or First Aid certificate'
        when 'l1ma_certificate' then 'L1MA certificate'
        when 'cpi_certificate' then 'CPI certificate'
        when 'pbs_certificate' then 'PBS certificate'
        else 'Agency-required hiring document' end,
      -- The I-9 step is met by the employee's choice: List A, or List B + List C.
      case when f.key = 'i9_documents' then c.uploads ? 'i9_list_a'
          or ((c.uploads ? 'identity_document' or c.uploads ? 'drivers_license') and c.uploads ? 'social_security_document')
        else c.uploads ? f.key end
    from person p join private.candidate_applications c on c.employee_id = p.user_id
    cross join lateral (
      select l.configuration from private.candidate_intake_links l
      where l.application_id = c.id and l.revoked_at is null
      order by l.created_at desc, l.id limit 1
    ) link
    cross join lateral jsonb_each_text(link.configuration) f
    where f.value = 'required'
    union all
    select 'training:' || t.id::text, t.topic_id,
      private.training_line_initialed(t.id) and coalesce((
        select s.next_due_on > p.today from public.training_signoffs s where s.requirement_id = t.id and not s.na
      ), true)
    from person p join public.training_requirements t on t.agency_id = p.agency_id and t.user_id = p.user_id
      and t.status <> 'waived_na'
  )
  select e.key, e.label, e.satisfied from evidence e;
$$;

revoke all on function private.employee_onboarding_items(uuid) from public, anon, authenticated;
