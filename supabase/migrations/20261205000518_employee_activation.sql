-- Employees use the existing profile, membership, site assignment and staffing records.
alter table public.profiles
  add column supervisor_id uuid references public.profiles on delete set null,
  add column employment_type text check (employment_type in ('full_time','part_time','temporary','contract','prn'));

alter table private.candidate_applications
  drop constraint candidate_applications_status_check,
  add constraint candidate_applications_status_check
    check (status in ('submitted','review','additional_info','rejected','withdrawn','hired')),
  add column employee_id uuid references public.profiles on delete set null unique;

create table private.employee_activations (
  user_id uuid primary key references public.profiles on delete cascade,
  agency_id uuid not null references public.agencies on delete cascade,
  role_key text not null,
  site_id uuid references public.sites on delete set null,
  site_required boolean not null default false,
  membership_expires_on date,
  contact_email text not null,
  token_hash bytea unique,
  expires_at timestamptz not null,
  claimed_by uuid,
  claimed_at timestamptz,
  activated_at timestamptz,
  created_by uuid not null references public.profiles on delete restrict,
  created_at timestamptz not null default now()
);
revoke all on private.employee_activations from public, anon, authenticated;

-- Actor is obtained by the edge function from Auth, never from its request body.
create function public.employee_provision(
  p_actor uuid, p_agency uuid, p_employee uuid, p_candidate uuid, p_input jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor_role text;
  target_role text := p_input->>'roleKey';
  capability public.app_role;
  candidate private.candidate_applications;
  applicant_name text;
  email text;
  name text;
  starts date := coalesce((p_input->>'startDate')::date, (now() at time zone 'America/Chicago')::date);
  site uuid := nullif(p_input->>'siteId', '')::uuid;
  supervisor uuid := nullif(p_input->>'supervisorId', '')::uuid;
  expiry date := (p_input->>'expiresOn')::date;
  employment_type text := p_input->>'employmentType';
  shift text := nullif(btrim(p_input->>'shift'), '');
  starts_min integer := (p_input->>'startMinute')::integer;
  ends_min integer := (p_input->>'endMinute')::integer;
  days smallint[];
  secret text;
  agency_code text;
begin
  select m.role_key into actor_role
    from public.memberships m
    join public.profiles pr on pr.id = m.user_id and pr.active
    join public.agency_roles r on r.agency_id = m.agency_id and r.template_key = m.role_key
    where m.agency_id = p_agency and m.user_id = p_actor
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)
      and r.permissions->'members.invite' = 'true'::jsonb;
  if actor_role is null or (target_role = 'administrator' and actor_role <> 'administrator')
    or (p_candidate is not null and actor_role not in ('administrator','hr')) then
    raise exception 'You cannot provision this employee.' using errcode = '42501';
  end if;

  select a.agency_code into agency_code from public.agencies a
    where a.id = p_agency and a.active and a.status = 'active';
  if agency_code is null then raise exception 'Agency unavailable.'; end if;
  capability := case target_role when 'dsp' then 'dsp' when 'administrator' then 'administrator'
    when 'house_manager' then 'manager' when 'program_manager' then 'manager' when 'nurse' then 'nurse'
    when 'hr' then 'hr' when 'auditor' then 'auditor' end;
  if capability is null or not exists (select 1 from public.agency_roles r
    where r.agency_id = p_agency and r.template_key = target_role) then
    raise exception 'Choose an available role.';
  end if;

  if site is not null and not exists (select 1 from public.sites s where s.id = site and s.agency_id = p_agency) then
    raise exception 'Choose a site in this agency.';
  end if;
  if supervisor is not null and not exists (select 1 from public.memberships m
    join public.profiles pr on pr.id = m.user_id and pr.active
    where m.user_id = supervisor and m.agency_id = p_agency
      and (m.expires_on is null or m.expires_on >= (now() at time zone 'America/Chicago')::date)) then
    raise exception 'Choose an active supervisor in this agency.';
  end if;
  if target_role = 'auditor' and expiry is null then raise exception 'Auditors require an access end date.'; end if;
  if expiry is not null and expiry < greatest(starts, (now() at time zone 'America/Chicago')::date) then
    raise exception 'Membership expiration must be on or after the start date.';
  end if;

  if p_candidate is not null then
    perform 1 from private.candidate_intake_links where id = p_candidate and agency_id = p_agency for update;
    if not found then raise exception 'Application unavailable.'; end if;
    select * into candidate from private.candidate_applications where id = p_candidate for update;
    if not found or candidate.status not in ('submitted','review','additional_info') then
      raise exception 'The application is no longer available to hire.';
    end if;
    applicant_name := nullif(btrim(candidate.answers->>'name'), '');
    if site is null or supervisor is null or employment_type is null or p_input->>'startDate' is null then
      raise exception 'Choose a site, supervisor, employment type, and start date.';
    end if;
    if employment_type <> 'prn' and shift is null then
      raise exception 'Choose a standing shift.';
    end if;
  end if;

  if employment_type = 'prn' then shift := null; end if;

  name := coalesce(applicant_name, nullif(btrim(p_input->>'fullName'), ''));
  email := coalesce(nullif(btrim(p_input->>'email'), ''), candidate.answers->>'email');
  if name is null or length(name) > 200 or email is null or length(email) > 254
    or email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Enter a valid employee name and contact email.';
  end if;
  if shift is not null then
    if site is null or length(shift) > 80 or jsonb_typeof(p_input->'days') is distinct from 'array'
      or starts_min is null or ends_min is null or starts_min not between 0 and 1439
      or ends_min not between 0 and 1439 or ends_min = starts_min then
      raise exception 'Choose valid shift hours and days.';
    end if;
    select array_agg(distinct value::smallint order by value::smallint) into days
      from jsonb_array_elements_text(p_input->'days');
    if days is null or exists (select 1 from unnest(days) d where d is null or d not between 0 and 6) then
      raise exception 'Choose valid shift days.';
    end if;
  end if;

  update public.profiles pr
    set home_agency_id = p_agency, username = p_input->>'username', full_name = name,
      job_title = coalesce(nullif(btrim(p_input->>'jobTitle'), ''), candidate.answers->>'position', target_role),
      active = false, must_change_password = false, hired_on = starts, supervisor_id = supervisor,
      employment_type = p_input->>'employmentType'
    where pr.id = p_employee and pr.home_agency_id is null
      and pr.email = lower(p_input->>'username') || '@' || lower(agency_code) || '.complyrer.user';
  if not found then raise exception 'Employee account unavailable.'; end if;

  insert into public.staff_assignments (agency_id, user_id, site_id, starts_on)
    select p_agency, p_employee, s.id, starts from public.sites s where s.agency_id = p_agency
      and (s.id = site or (site is null and target_role in ('house_manager','nurse')));
  if shift is not null then
    insert into public.hr_staffing_patterns (agency_id, site_id, staff_id, shift_label, days, windows,
      weekly_hours, effective_from, created_by)
    values (p_agency, site, p_employee, shift, days,
      jsonb_build_array(jsonb_build_object(
        'start', to_char(make_time(starts_min / 60, starts_min % 60, 0), 'HH24:MI'),
        'end', to_char(make_time(ends_min / 60, ends_min % 60, 0), 'HH24:MI'))),
      cardinality(days) * ((ends_min - starts_min + 1440) % 1440) / 60.0, starts, p_actor);
  end if;

  secret := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.employee_activations(user_id, agency_id, role_key, site_id, site_required, membership_expires_on,
    contact_email, token_hash, expires_at, created_by)
  values(p_employee, p_agency, target_role, site, site is not null, expiry, email,
    extensions.digest(secret, 'sha256'), now() + interval '3 days', p_actor);
  if p_candidate is not null then
    if candidate.answers ? 'emergency_name' and candidate.answers ? 'emergency_phone' then
      insert into public.hr_emergency_contacts (agency_id, staff_id, contact_name, relationship, phone, updated_by)
        values (p_agency, p_employee, candidate.answers->>'emergency_name',
          coalesce(candidate.answers->>'emergency_relationship', ''), candidate.answers->>'emergency_phone', p_actor);
    end if;
    update private.candidate_applications set status = 'hired', employee_id = p_employee, updated_at = now()
      where id = p_candidate;
    update private.candidate_intake_links set revoked_at = now()
      where application_id = p_candidate and revoked_at is null and submitted_at is null;
  end if;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata)
    values (p_agency, p_actor, 'employee.provisioned', 'profile', p_employee,
      jsonb_build_object('role', target_role, 'applicationId', p_candidate));
  return jsonb_build_object('token', secret, 'employeeId', p_employee, 'email', email);
end;
$$;

create function public.employee_activation_claim(p_token text, p_claim uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare employee uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_claim is null then return null; end if;
  update private.employee_activations a set claimed_by = p_claim, claimed_at = now()
    where token_hash = extensions.digest(p_token, 'sha256')
      and a.claimed_by is null and a.activated_at is null and a.expires_at > clock_timestamp()
      and (a.membership_expires_on is null or a.membership_expires_on >= (now() at time zone 'America/Chicago')::date)
      and exists (select 1 from public.agencies g where g.id = a.agency_id and g.active and g.status = 'active')
    returning a.user_id into employee;
  return employee;
end;
$$;

create function public.employee_activation_finish(p_employee uuid, p_claim uuid, p_success boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare invitation private.employee_activations;
declare capability public.app_role;
begin
  select * into invitation from private.employee_activations
    where user_id = p_employee and claimed_by = p_claim and activated_at is null for update;
  if not found then return false; end if;
  if p_success is distinct from true then
    update private.employee_activations set claimed_by = null, claimed_at = null where user_id = p_employee;
    return false;
  end if;
  if not exists (select 1 from public.agencies a where a.id = invitation.agency_id and a.active and a.status = 'active')
    or not exists (select 1 from public.agency_roles r
      where r.agency_id = invitation.agency_id and r.template_key = invitation.role_key) then
    raise exception 'Employee access requires HR review.';
  end if;
  if invitation.site_required and invitation.site_id is null then
    raise exception 'The assigned site is no longer available.';
  end if;
  capability := case invitation.role_key when 'dsp' then 'dsp' when 'administrator' then 'administrator'
    when 'house_manager' then 'manager' when 'program_manager' then 'manager' when 'nurse' then 'nurse'
    when 'hr' then 'hr' when 'auditor' then 'auditor' end;
  insert into public.memberships (agency_id, user_id, role, role_key, site_id, expires_on)
    values (invitation.agency_id, p_employee, capability, invitation.role_key, invitation.site_id,
      invitation.membership_expires_on);
  update public.profiles set active = true where id = p_employee and home_agency_id = invitation.agency_id;
  update private.employee_activations set activated_at = now(), token_hash = null,
    claimed_by = null, claimed_at = null where user_id = p_employee;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id)
    values (invitation.agency_id, p_employee, 'employee.activated', 'profile', p_employee);
  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
    values (invitation.agency_id, p_employee, 'employee.activated', 'Your employee account is active',
      'Open Employee Hub to see your onboarding requirements.', '/hub/binder', 'profile', p_employee::text);
  return true;
end;
$$;

create function public.employee_activation_manage(p_agency uuid, p_employee uuid, p_action text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare token text;
declare invite private.employee_activations;
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee activation unavailable.' using errcode = '42501'; end if;
  select * into invite from private.employee_activations where agency_id = p_agency and user_id = p_employee for update;
  if not found or invite.activated_at is not null then raise exception 'No pending employee activation.'; end if;
  if invite.role_key = 'administrator' and not private.role_key_in(p_agency, '{administrator}') then
    raise exception 'Only an administrator can manage this invitation.' using errcode = '42501';
  end if;
  if invite.claimed_at > now() - interval '10 minutes' then raise exception 'Activation is currently in progress.'; end if;
  if p_action = 'renew' then token := encode(extensions.gen_random_bytes(32), 'hex');
  elsif p_action is distinct from 'revoke' then raise exception 'Invalid activation action.'; end if;
  update private.employee_activations set
    token_hash = extensions.digest(token, 'sha256'), expires_at = now() + interval '3 days',
    claimed_at = null, claimed_by = null where user_id = p_employee;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id)
    values (p_agency, auth.uid(), 'employee.activation_' || p_action, 'profile', p_employee);
  return jsonb_build_object('token', token);
end;
$$;

create function public.employee_activation_status(p_agency uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee activation unavailable.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'employeeId', a.user_id, 'applicationId', c.id, 'name', p.full_name,
    'activatedAt', a.activated_at, 'expiresAt', a.expires_at, 'revoked', a.token_hash is null and a.activated_at is null
  ) order by a.created_at desc)
    from private.employee_activations a join public.profiles p on p.id = a.user_id
    left join private.candidate_applications c on c.employee_id = a.user_id
    where a.agency_id = p_agency), '[]');
end;
$$;

revoke all on function public.employee_provision(uuid,uuid,uuid,uuid,jsonb),
  public.employee_activation_claim(text,uuid), public.employee_activation_finish(uuid,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.employee_provision(uuid,uuid,uuid,uuid,jsonb),
  public.employee_activation_claim(text,uuid), public.employee_activation_finish(uuid,uuid,boolean)
  to service_role;

revoke all on function public.employee_activation_manage(uuid,uuid,text), public.employee_activation_status(uuid)
  from public, anon;
grant execute on function public.employee_activation_manage(uuid,uuid,text), public.employee_activation_status(uuid)
  to authenticated;

-- Employment attributes are HR-managed, including for older profiles under the self-update policy.
create function private.guard_employment_attributes() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon','authenticated') then
    new.employment_type := old.employment_type;
    new.supervisor_id := old.supervisor_id;
    new.hired_on := old.hired_on;
  end if;
  return new;
end;
$$;

create trigger guard_employment_attributes before update on public.profiles
for each row execute function private.guard_employment_attributes();
