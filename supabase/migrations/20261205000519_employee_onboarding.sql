-- Completion is evaluated against the same source records used by Binder Board,
-- Documents and compliance. Only exceptions and notification state are stored.
alter table private.employee_activations add column last_onboarding_status text not null default 'hired'
  check (last_onboarding_status in ('hired','partial','complete'));

create table private.employee_onboarding_exceptions (
  user_id uuid not null references private.employee_activations on delete cascade,
  requirement_key text not null,
  reason text not null,
  recorded_by uuid references public.profiles on delete set null,
  recorded_at timestamptz not null default now(),
  primary key (user_id, requirement_key)
);
revoke all on private.employee_onboarding_exceptions from public, anon, authenticated;

create table private.employee_onboarding_documents (
  user_id uuid not null references private.employee_activations on delete cascade,
  document_id uuid not null references public.hr_documents on delete cascade,
  assigned_by uuid references public.profiles on delete set null,
  assigned_at timestamptz not null default now(),
  primary key (user_id, document_id)
);
revoke all on private.employee_onboarding_documents from public, anon, authenticated;

create function private.onboarding_evidence_words(p_text text) returns text[]
language sql immutable set search_path = '' as $$
  with plain as (
    select btrim(regexp_replace(lower(replace(replace(p_text, '''', ''), '’', '')), '[^a-z0-9]+', ' ', 'g')) as name
  ), canonical as (
    select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(name,
      '\mlevel (1|i|one) med(ication)? aide\M', 'l1ma', 'g'),
      '\mcrisis prevention( institute| intervention)?\M', 'cpi', 'g'),
      '\mpositive behaviou?r(al)? supports?\M', 'pbs', 'g'),
      '\mcardiopulmonary resuscitation\M', 'cpr', 'g'),
      '\mdrivers? licen[sc]e\M', 'driverslicense', 'g'),
      '\macknowledgement\M', 'acknowledgment', 'g') as name
    from plain
  )
  select regexp_split_to_array(name, ' ') from canonical where name <> '';
$$;

create function private.onboarding_evidence_matches(p_requirement text, p_evidence text) returns boolean
language sql immutable set search_path = '' as $$
  with words as (
    select private.onboarding_evidence_words(p_requirement) as required_words,
      private.onboarding_evidence_words(p_evidence) as evidence_words
  ), specific as (
    select required_words, evidence_words, array(
      select word from unnest(required_words) as r(word)
      where word not in ('and','or','the','of','certification','certificate','certified','training','course','card','current')
    ) as specific_words from words
  )
  select coalesce(cardinality(required_words) > 0 and evidence_words @>
    (case when cardinality(specific_words) > 0 then specific_words else required_words end), false)
  from specific;
$$;

create function private.employee_onboarding_items(p_employee uuid)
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
      case f.key when 'identity_document' then 'Government identification'
        when 'social_security_document' then 'Social Security documentation'
        when 'drivers_license' then 'Driver’s license'
        when 'resume' then 'Résumé'
        when 'education_certificate' then 'Education certificate'
        when 'cpr_certificate' then 'CPR or First Aid certificate'
        else 'Agency-required hiring document' end,
      c.uploads ? f.key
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

create function private.employee_onboarding_view(p_employee uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with checks as (
    select i.*, ex.reason, ex.recorded_by, ex.recorded_at
    from private.employee_onboarding_items(p_employee) i
    left join private.employee_onboarding_exceptions ex
      on ex.user_id = p_employee and ex.requirement_key = i.key and i.key <> 'binder:setup'
  ), summary as (
    select count(*) total, count(*) filter (where not satisfied and reason is null) remaining,
      coalesce(jsonb_agg(jsonb_build_object('key', key, 'label', label, 'satisfied', satisfied,
        'reason', reason, 'exceptionBy', recorded_by, 'exceptionAt', recorded_at) order by label), '[]') items
    from checks
  )
  select jsonb_build_object('status', case when a.activated_at is null then 'hired'
      when s.remaining = 0 and exists (
        select 1 from public.memberships m where m.user_id = a.user_id and m.agency_id = a.agency_id
      ) then 'complete' else 'partial' end, 'remaining', s.remaining, 'total', s.total, 'items', s.items)
  from private.employee_activations a cross join summary s where a.user_id = p_employee;
$$;

create or replace function public.employee_activation_status(p_agency uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee activation unavailable.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'employeeId', a.user_id, 'applicationId', c.id, 'name', p.full_name, 'username', p.username,
    'roleKey', a.role_key, 'activatedAt', a.activated_at, 'expiresAt', a.expires_at,
    'revoked', a.token_hash is null and a.activated_at is null,
    'onboarding', private.employee_onboarding_view(a.user_id) - 'items'
  ) order by a.created_at desc)
    from private.employee_activations a join public.profiles p on p.id = a.user_id
    left join private.candidate_applications c on c.employee_id = a.user_id
    where a.agency_id = p_agency), '[]');
end;
$$;

create function public.employee_onboarding(p_agency uuid, p_employee uuid, p_action text default 'view',
  p_key text default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actual_reason text := nullif(btrim(p_reason), '');
begin
  if not private.can_manage_candidates(p_agency) or not exists (
    select 1 from private.employee_activations where agency_id = p_agency and user_id = p_employee
  ) then raise exception 'Employee onboarding unavailable.' using errcode = '42501'; end if;
  if p_action = 'exception' then
    if actual_reason is null or length(actual_reason) > 2000 or p_key = 'binder:setup' or not exists (
      select 1 from private.employee_onboarding_items(p_employee) where key = p_key and not satisfied
    ) then raise exception 'Choose an outstanding requirement and give an exception reason.'; end if;
    insert into private.employee_onboarding_exceptions (user_id, requirement_key, reason, recorded_by)
      values (p_employee, p_key, actual_reason, auth.uid()) on conflict (user_id, requirement_key)
      do update set reason = excluded.reason, recorded_by = excluded.recorded_by, recorded_at = now();
  elsif p_action = 'revoke_exception' then
    delete from private.employee_onboarding_exceptions where user_id = p_employee and requirement_key = p_key;
    if not found then raise exception 'No exception on file.'; end if;
  elsif p_action = 'view' then
    return private.employee_onboarding_view(p_employee);
  else
    raise exception 'Unknown onboarding action.';
  end if;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata)
    values (p_agency, auth.uid(), 'employee.onboarding_' || p_action, 'profile', p_employee,
      jsonb_build_object('requirement', p_key, 'reason', actual_reason));
  return private.employee_onboarding_view(p_employee);
end;
$$;

create function public.employee_onboarding_assign(p_agency uuid, p_employee uuid,
  p_kind text, p_key text, p_due date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare employee private.employee_activations;
declare document_id uuid;
declare current_site uuid;
declare inserted integer;
begin
  if not private.can_manage_candidates(p_agency) then raise exception 'Employee onboarding unavailable.' using errcode = '42501'; end if;
  select * into employee from private.employee_activations
    where agency_id = p_agency and user_id = p_employee and activated_at is not null for update;
  if not found then raise exception 'This employee has not activated their account.'; end if;
  select m.site_id into current_site from public.memberships m where m.agency_id = p_agency and m.user_id = p_employee;
  if not found then raise exception 'This employee no longer belongs to the agency.'; end if;
  if p_kind = 'training' then
    if p_key is null or p_key !~ '^chk-[1-5]-[0-9]{2}$' or current_site is null then
      raise exception 'Choose a site checklist topic.';
    end if;
    insert into public.training_requirements (agency_id, user_id, topic_id, site_id, source, due_on)
    select p_agency, p_employee, p_key, current_site, 'checklist', p_due
    where not exists (select 1 from public.training_requirements t
      where t.agency_id = p_agency and t.user_id = p_employee and t.site_id = current_site
        and t.topic_id = p_key and t.individual_id is null)
    on conflict do nothing;
  elsif p_kind = 'document' then
    select d.id into document_id from public.hr_documents d where d.agency_id = p_agency and d.active
      and d.id = p_key::uuid and (nullif(btrim(d.body), '') is not null or nullif(btrim(d.file_url), '') is not null);
    if not found then raise exception 'Choose an active, readable HR document.'; end if;
    insert into private.employee_onboarding_documents (user_id, document_id, assigned_by)
      values (p_employee, document_id, auth.uid()) on conflict do nothing;
  else
    raise exception 'Unknown assignment type.';
  end if;
  get diagnostics inserted = row_count;
  if inserted > 0 then
    insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, metadata)
      values (p_agency, auth.uid(), 'employee.onboarding_assigned', 'profile', p_employee,
        jsonb_build_object('kind', p_kind, 'key', p_key, 'dueOn', p_due));
    insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
      values (p_agency, p_employee, 'employee.onboarding_assigned', 'New onboarding requirement',
        case when p_kind = 'document' then 'Open Documents to acknowledge the assigned item.' else 'Open Training to see your new topic.' end,
        case when p_kind = 'document' then '/hub/documents' else '/training' end,
        'profile', p_employee::text);
  end if;
  return private.employee_onboarding_view(p_employee);
end;
$$;

-- Give each activated employee their own lifecycle status in Employee Hub.
create function public.my_employee_onboarding(p_agency uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select (v.result - 'items') || jsonb_build_object('pending', coalesce((
    select jsonb_agg(jsonb_build_object('key', i->>'key', 'label', i->>'label'))
    from jsonb_array_elements(v.result->'items') i
    where not (i->>'satisfied')::boolean and i->>'reason' is null
  ), '[]')) from private.employee_activations a
  cross join lateral (select private.employee_onboarding_view(a.user_id) as result) v
  where a.agency_id = p_agency and a.user_id = auth.uid() and a.activated_at is not null
    and private.has_agency(a.agency_id);
$$;

create function private.sweep_employee_onboarding() returns void
language plpgsql security definer set search_path = '' as $$
declare employee record;
declare status text;
declare day_key text := (now() at time zone 'America/Chicago')::date::text;
begin
  insert into public.notifications (agency_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
    select l.agency_id, 'hr', 'candidate.review_reminder', 'Candidate application needs attention',
      case when a.status = 'additional_info' then 'Requested candidate documents are still outstanding.'
        else 'An application is waiting for review in Employee Hub.' end,
      '/hub/candidates', 'candidate_intake', a.id::text, 'candidate:review:' || a.id || ':' || day_key
    from private.candidate_applications a join private.candidate_intake_links l on l.id = a.id
    join public.agencies g on g.id = l.agency_id and g.active and g.status = 'active'
    where a.status in ('submitted','review','additional_info') and day_key::date - (a.updated_at at time zone 'America/Chicago')::date >= 2
      and (day_key::date - (a.updated_at at time zone 'America/Chicago')::date) % 7 = 2
    on conflict do nothing;

  for employee in select a.*, p.hired_on from private.employee_activations a
    join public.profiles p on p.id = a.user_id and p.active
    join public.agencies g on g.id = a.agency_id and g.active and g.status = 'active'
    join public.memberships m on m.agency_id = a.agency_id and m.user_id = a.user_id
    where a.activated_at is not null and (m.expires_on is null or m.expires_on >= day_key::date) order by a.user_id for update of a loop
    status := private.employee_onboarding_view(employee.user_id)->>'status';
    if status <> employee.last_onboarding_status then
      update private.employee_activations set last_onboarding_status = status where user_id = employee.user_id;
      insert into public.audit_events (agency_id, action, target_type, target_id, metadata)
        values (employee.agency_id, 'employee.onboarding_status', 'profile', employee.user_id,
          jsonb_build_object('status', status, 'actor', 'onboarding_job'));
      insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id)
        values (employee.agency_id, employee.user_id, 'employee.onboarding_status', 'Onboarding status updated',
          case status when 'complete' then 'You are fully onboarded.' else 'You have outstanding onboarding requirements.' end,
          '/hub/binder', 'profile', employee.user_id::text);
    end if;
    if status = 'partial' and employee.hired_on < day_key::date
      and (day_key::date - employee.hired_on) % 7 = 0 then
      insert into public.notifications (agency_id, user_id, role_key, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
        values (employee.agency_id, employee.user_id, null, 'employee.onboarding_reminder',
            'Onboarding requirements due', 'Check your binder and outstanding HR documents.', '/hub/binder',
            'profile', employee.user_id::text, 'onboarding:staff:' || employee.user_id || ':' || day_key),
          (employee.agency_id, null, 'hr', 'employee.onboarding_reminder',
            'Employee onboarding needs review', 'Review the outstanding requirements in Employee Hub.', '/hub/candidates',
            'profile', employee.user_id::text, 'onboarding:hr:' || employee.user_id || ':' || day_key)
        on conflict do nothing;
    end if;
  end loop;
end;
$$;

revoke all on function private.employee_onboarding_items(uuid), private.employee_onboarding_view(uuid),
  private.sweep_employee_onboarding() from public, anon, authenticated;
revoke all on function public.employee_onboarding(uuid,uuid,text,text,text), public.my_employee_onboarding(uuid),
  public.employee_onboarding_assign(uuid,uuid,text,text,date) from public, anon;
grant execute on function public.employee_onboarding(uuid,uuid,text,text,text), public.my_employee_onboarding(uuid),
  public.employee_onboarding_assign(uuid,uuid,text,text,date) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('employee-onboarding-reminders', '15 13 * * *', 'select private.sweep_employee_onboarding()');
  end if;
end;
$$;

-- New hires cannot satisfy their own mandatory items by replacing the snapshot.
-- Existing binder behavior is preserved for legacy staff.
create function private.guard_new_hire_binder_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare subject uuid := case when tg_op = 'INSERT' then new.staff_id else old.staff_id end;
declare agency uuid := case when tg_op = 'INSERT' then new.agency_id else old.agency_id end;
begin
  if auth.uid() is not null and (
    exists (select 1 from private.employee_activations where user_id = subject and agency_id = agency)
    or (tg_op = 'UPDATE' and exists (select 1 from private.employee_activations
          where user_id = new.staff_id and agency_id = new.agency_id))
  ) then
    if tg_op = 'INSERT' then
      if not private.can_manage_candidates(agency) then
        raise exception 'HR initializes the onboarding binder.' using errcode = '42501';
      end if;
    elsif tg_op = 'DELETE' or new.sections is distinct from old.sections
      or new.staff_id is distinct from old.staff_id or new.agency_id is distinct from old.agency_id then
      raise exception 'An onboarding binder snapshot cannot be replaced.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger guard_new_hire_binder_snapshot
before insert or update or delete on public.hr_binders
for each row execute function private.guard_new_hire_binder_snapshot();
