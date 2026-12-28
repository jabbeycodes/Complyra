-- T791: a shift note that says someone fell and was hurt asks for an event
-- report (GER).
--
-- Root cause: a shift note is free text and nothing read it. Every reminder
-- about events (approve, follow up, close) starts from a ger_reports row, so an
-- injury written only in a note was never asked about and never overdue.
--
--   1. Saving a note, or a task comment on it, opens ONE prompt when the words
--      say a fall with an injury. The same fall in the next shift's note, or
--      one that already has a submitted report, does not open another.
--   2. The note's author is told. If the author cannot file, the managers are.
--   3. Submitting a Fall, Injury or ER/Hospital visit report closes it.
--   4. Setting it aside needs a reason, and tells the managers when the person
--      doing it does not manage event reports.
--   5. Left open past the agency's High-severity hours (24 unless changed), the
--      existing 15-minute event sweep tells the managers.
--
-- Clients can only read the table. Notes already on file are not scanned, so a
-- deploy sends no notices. Apply BEFORE the app ships; the old app keeps
-- working, and its notices open the person's shift notes.

begin;

create table if not exists public.fall_report_prompts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  individual_id uuid not null,
  note_id uuid not null references public.shift_notes (id) on delete cascade,
  note_date date not null,
  author_user_id uuid references public.profiles (id) on delete set null,
  author_name text not null default '',
  status text not null default 'open' check (status in ('open', 'reported', 'dismissed')),
  due_at timestamptz not null,
  ger_report_id uuid references public.ger_reports (id) on delete set null,
  dismissed_by uuid references public.profiles (id) on delete set null,
  dismissed_by_name text not null default '',
  dismiss_reason text not null default '' check (char_length(dismiss_reason) <= 500),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'dismissed' or btrim(dismiss_reason) <> ''),
  foreign key (individual_id, agency_id) references public.individuals (id, agency_id) on delete cascade
);
create index if not exists fall_report_prompts_individual_idx
  on public.fall_report_prompts (agency_id, individual_id, note_date);
create index if not exists fall_report_prompts_note_idx on public.fall_report_prompts (note_id);
create unique index if not exists fall_report_prompts_one_open_per_note
  on public.fall_report_prompts (note_id) where status = 'open';
create index if not exists fall_report_prompts_open_due_idx
  on public.fall_report_prompts (agency_id, due_at) where status = 'open';
create index if not exists fall_report_prompts_author_idx on public.fall_report_prompts (author_user_id);
create index if not exists fall_report_prompts_report_idx on public.fall_report_prompts (ger_report_id);
create index if not exists fall_report_prompts_dismissed_by_idx on public.fall_report_prompts (dismissed_by);

alter table public.fall_report_prompts enable row level security;
alter table public.fall_report_prompts force row level security;
-- The author sees their own. Managers who work event reports, and auditors,
-- see every one for the people they can read (nurses: the whole agency, as
-- for the reports themselves).
drop policy if exists fall_report_prompts_select on public.fall_report_prompts;
create policy fall_report_prompts_select on public.fall_report_prompts
for select to authenticated
using (
  (private.can_read_individual(agency_id, individual_id) or private.role_key_in(agency_id, '{nurse}'))
  and (author_user_id = (select auth.uid())
       or private.has_permission(agency_id, 'ger.resolve')
       or private.role_key_in(agency_id, '{auditor}'))
);
select private.apply_viewer_guard('public.fall_report_prompts');
revoke all on public.fall_report_prompts from public, anon, authenticated;
grant select on public.fall_report_prompts to authenticated;
grant all on public.fall_report_prompts to service_role;

-- 20261224180000's list with one row added.
create or replace function private.discharge_write_guard_exemptions()
returns table (table_name text, mode text, reason text)
language sql
immutable
as $$
  values
    -- Insert-only guard: no NEW report for a discharged person; a report about
    -- something that happened before the discharge can still be reviewed and
    -- closed.
    ('ger_reports', 'insert_only',
     'Event reports: new reports refused; pre-discharge reports must still be reviewed and closed.'),
    ('controlled_med_count_lines', 'insert_only',
     'Controlled counts: no new count for a discharged person; a difference found before the discharge must still be closed.'),
    -- Lifecycle records written by discharge / re-admit / transfer themselves.
    ('ownership_assignments', 'exempt',
     'T777: who owns the ISP admission and each event report follow-up. Written only by triggers and set_admission_owner (which refuses a discharged person); a discharged person''s open event reports still change hands.'),
    ('fall_report_prompts', 'exempt',
     'T791: asks for an event report after a shift note says someone fell and was hurt. Written only by triggers and dismiss_fall_prompt; a prompt open at discharge must still be answered.'),
    ('individual_discharges', 'exempt',
     'Written only by discharge_individual / readmit_individual (no client write policy); the discharge row is written for a discharged person by design.'),
    ('individual_transfers', 'exempt',
     'Written only by transfer_individual (no client write policy); a discharged person cannot be moved (transfer_person_for_caller refuses).'),
    -- Append-only history written by triggers / RPCs on a guarded parent
    -- table; clients can only select them. The parent''s guard already refuses
    -- the write that would produce a history row.
    ('staff_assignment_history', 'exempt',
     'Archive of removed assignments, written by the staff_assignments delete trigger, including during the discharge itself; no client access.'),
    ('behavior_entry_history', 'exempt', 'Correction history of behavior_entries (guarded); trigger-written, select-only.'),
    ('health_track_entry_history', 'exempt', 'Correction history of health_track_entries (guarded); trigger-written, select-only.'),
    ('med_dose_mark_history', 'exempt', 'Correction history of med_dose_marks (guarded); trigger-written, select-only.'),
    ('menu_entry_history', 'exempt', 'Correction history of menu_entries (guarded); trigger-written, select-only.'),
    ('shift_note_history', 'exempt', 'Correction history of shift_notes (guarded); trigger-written, select-only.'),
    ('consent_packet_audit', 'exempt', 'Audit trail of consent_packets (guarded); RPC-written, select-only.'),
    -- Staff-side and house-side records that name a person but belong to the
    -- staff member, the house or the audit. They must keep working after the
    -- person leaves (end a pattern, waive training, void a purchase, score an
    -- audit item). Batch writers that create them skip discharged people.
    ('hr_staffing_patterns', 'exempt',
     'HR staffing pattern of a staff member; HR must still end or edit a pattern that named a person who has left.'),
    ('training_requirements', 'exempt',
     'Staff training line; must still be waived or completed after the person leaves. Generators skip discharged people.'),
    ('training_checklists', 'exempt',
     'Staff sign-off record for person-specific training; the staff member''s training history, not the person''s chart.'),
    ('house_card_entries', 'exempt',
     'House money ledger (site-scoped); past purchases attributed to the person must still be voided or corrected. The person picker lists active people only.'),
    ('message_threads', 'exempt',
     'Internal messaging; every reply touches the thread row. Readers are already limited by can_read_individual.'),
    ('qa_audit_items', 'exempt',
     'QA audit of the record; auditors read the archive and must still score, dispute and resolve items about a discharged person.')
$$;
revoke all on function private.discharge_write_guard_exemptions() from public, anon;
grant execute on function private.discharge_write_guard_exemptions() to authenticated;

-- ---------------------------------------------------------------------------
-- 1. What counts as a fall with an injury. src/data/fallPrompts.ts holds the
--    same rules for the demo store; its test fails if they stop matching.
-- ---------------------------------------------------------------------------

create or replace function private.says_fall_with_injury(p_text text)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  w text := lower(coalesce(p_text, ''));
begin
  w := regexp_replace(w, '[''’]', '', 'g');
  w := regexp_replace(w, '[.!?;:\r\n]+', ' . ', 'g');
  w := regexp_replace(w, '[,()–—-]+', ' , ', 'g');
  w := ' ' || btrim(regexp_replace(w, '[^a-z0-9.,]+', ' ', 'g')) || ' ';
  return regexp_replace(regexp_replace(w,
      ' (?:(?:fell|fall|falls|falling|fallen) (?:back )?(?:asleep|behind|short|through|apart|ill|sick|in love)|falls? (?:risk|risks|prevention|precaution|precautions|protocol|mat|mats|alarm|assessment|plan|season|festival|leaves|colors|weather|decorations|party|theme|themed|craft|crafts)|(?:risk|risks|fear|history|chance) (?:of|for) (?:a )?(?:falls|fall|falling)|(?:almost|nearly|near) (?:fell|fall|falls|falling|fallen)|(?:prevent|preventing|avoid|avoiding) (?:a |any )?(?:falls|fall|falling)|slips? (?:, )?trips? (?:, )?(?:or|and) falls?)(?= )', ' ,', 'g'),
      ' (?:no|not|never|without|denies|denied|deny|didnt|doesnt|dont|hasnt|havent|hadnt|wasnt|isnt|0|zero)(?: (?:a|an|any|the|her|his|their|of|or|to|had|have|has|having|been|be|get|got|getting|new|recent|further|more|other|additional|apparent|visible|obvious|noted|known|actual|actually|experience|experienced|sign|signs|report|reports|reported|complaint|complaints|complain|complained|appear|appeared|seem|seemed|need|needed|go|went|taken|serious|injury|injuries))*(?: (?:fell|fall|falls|falling|fallen))(?= )', ' ,', 'g')
    ~ ' (?:fell|fall|falls|falling|fallen|slipped|tripped|collapsed|slid (?:off|onto|to|out)|found (?:her |him |them )?(?:lying |laying |sitting )?on (?:the |her |his |their )?(?:floor|ground)|lost (?:her |his |their )?(?:balance|footing))(?= )'
    and regexp_replace(w,
      ' (?:no|not|never|without|denies|denied|deny|didnt|doesnt|dont|hasnt|havent|hadnt|wasnt|isnt|0|zero)(?: (?:a|an|any|the|her|his|their|of|or|to|had|have|has|having|been|be|get|got|getting|new|recent|further|more|other|additional|apparent|visible|obvious|noted|known|actual|actually|experience|experienced|sign|signs|report|reports|reported|complaint|complaints|complain|complained|appear|appeared|seem|seemed|need|needed|go|went|taken|serious))*(?: (?:injury|injuries|injured|hurt|hurts|bruise|bruises|bruised|bruising|cut|cuts|bleeding|bled|bloody|scrape|scrapes|scraped|scratch|scratches|scratched|abrasion|abrasions|laceration|lacerations|gash|swelling|swollen|swelled|fracture|fractures|fractured|broken|sprain|sprained|dislocated|wound|wounds|concussion|bump|bumped|knot|pain|painful|sore|soreness|aching|limping|limp|stitches|unconscious|er|hospital|ambulance|911|urgent care|emergency room|(?:hit|struck|banged|broke|twisted|skinned) (?:her |his |their |the )?(?:head|face|chin|nose|mouth|tooth|teeth|arm|elbow|wrist|hand|finger|shoulder|back|hip|leg|knee|knees|ankle|foot|toe|rib|ribs)))(?: (?:or|nor)(?: (?:a|an|any|the|her|his|their|of|or|to|had|have|has|having|been|be|get|got|getting|new|recent|further|more|other|additional|apparent|visible|obvious|noted|known|actual|actually|experience|experienced|sign|signs|report|reports|reported|complaint|complaints|complain|complained|appear|appeared|seem|seemed|need|needed|go|went|taken|serious))*(?: (?:injury|injuries|injured|hurt|hurts|bruise|bruises|bruised|bruising|cut|cuts|bleeding|bled|bloody|scrape|scrapes|scraped|scratch|scratches|scratched|abrasion|abrasions|laceration|lacerations|gash|swelling|swollen|swelled|fracture|fractures|fractured|broken|sprain|sprained|dislocated|wound|wounds|concussion|bump|bumped|knot|pain|painful|sore|soreness|aching|limping|limp|stitches|unconscious|er|hospital|ambulance|911|urgent care|emergency room|(?:hit|struck|banged|broke|twisted|skinned) (?:her |his |their |the )?(?:head|face|chin|nose|mouth|tooth|teeth|arm|elbow|wrist|hand|finger|shoulder|back|hip|leg|knee|knees|ankle|foot|toe|rib|ribs))))*(?= )', ' ,', 'g')
    ~ ' (?:injury|injuries|injured|hurt|hurts|bruise|bruises|bruised|bruising|cut|cuts|bleeding|bled|bloody|scrape|scrapes|scraped|scratch|scratches|scratched|abrasion|abrasions|laceration|lacerations|gash|swelling|swollen|swelled|fracture|fractures|fractured|broken|sprain|sprained|dislocated|wound|wounds|concussion|bump|bumped|knot|pain|painful|sore|soreness|aching|limping|limp|stitches|unconscious|er|hospital|ambulance|911|urgent care|emergency room|(?:hit|struck|banged|broke|twisted|skinned) (?:her |his |their |the )?(?:head|face|chin|nose|mouth|tooth|teeth|arm|elbow|wrist|hand|finger|shoulder|back|hip|leg|knee|knees|ankle|foot|toe|rib|ribs))(?= )';
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Who is told.
-- ---------------------------------------------------------------------------

-- 'needed': the author, or the managers if the author cannot file.
-- 'overdue': the managers and the author. 'dismissed': the managers.
-- Managers are the people who work event reports for the home, as in
-- notify_ger_deadline; if there are none, the administrators.
create or replace function private.notify_fall_prompt(p_prompt public.fall_report_prompts, p_kind text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_site uuid;
  v_person text;
  v_day text := to_char(p_prompt.note_date, 'Mon FMDD');
  v_author uuid;
  v_people uuid[];
  v_count integer;
begin
  select site_id, full_name into v_site, v_person
  from public.individuals where id = p_prompt.individual_id and agency_id = p_prompt.agency_id;

  select m.user_id into v_author
  from public.memberships m
  join public.agency_roles ar on ar.agency_id = m.agency_id and ar.template_key = coalesce(m.role_key, m.role::text)
  where m.agency_id = p_prompt.agency_id and m.user_id = p_prompt.author_user_id
    and private.active_member_role(m.agency_id, m.user_id) is not null
    and coalesce((ar.permissions ->> 'ger.create')::boolean, false)
  limit 1;

  if p_kind = 'needed' and v_author is not null then
    v_people := array[v_author];
  else
    select array_agg(m.user_id) into v_people
    from public.memberships m
    where m.agency_id = p_prompt.agency_id
      and (m.site_id is null or m.site_id = v_site or private.active_member_role(m.agency_id, m.user_id) = 'house_manager')
      and private.can_act_on_ger(m.agency_id, m.user_id, v_site, 'ger.resolve');
    if v_people is null then
      select array_agg(m.user_id) into v_people
      from public.memberships m
      where m.agency_id = p_prompt.agency_id
        and private.active_member_role(m.agency_id, m.user_id) = 'administrator';
    end if;
    if p_kind = 'overdue' and v_author is not null then v_people := v_people || v_author; end if;
  end if;

  insert into public.notifications (agency_id, user_id, type, title, body, deep_link, entity_type, entity_id, dedupe_key)
  select p_prompt.agency_id, u, 'incident.followup',
    case p_kind when 'needed' then 'Event report needed: a fall with an injury'
                when 'overdue' then 'Event report overdue: a fall with an injury'
                else 'A fall was marked as not needing an event report' end,
    coalesce(v_person, 'An Individual') || ': ' || case p_kind
      when 'needed' then 'a shift note for ' || v_day || ' says this person fell and was hurt. File an event report by '
        || to_char(p_prompt.due_at at time zone 'America/Chicago', 'Mon FMDD, FMHH12:MI AM') || ', or say why one is not needed.'
      when 'overdue' then 'a shift note for ' || v_day || ' says this person fell and was hurt. No event report has been submitted.'
      else 'the shift note is from ' || v_day || '. ' || coalesce(nullif(p_prompt.dismissed_by_name, ''), 'A staff member')
        || ' said no report is needed. Open this to check the reason.' end,
    '/plans/' || p_prompt.individual_id || '#chart-shift-notes', 'fall_prompt', p_prompt.id::text,
    'fall_prompt:' || p_prompt.id || ':' || p_kind || ':' || u
  from (select distinct unnest(v_people) as u) people
  on conflict (agency_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The note asks. The report answers.
-- ---------------------------------------------------------------------------

-- One lock per person, taken by both sides, so two notes saved at once (or a
-- note and its report) cannot miss each other.
create or replace function private.lock_fall_prompts(p_individual_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  select pg_advisory_xact_lock(hashtextextended('fall_report_prompt:' || p_individual_id::text, 0));
$$;

-- Within a day either side: a night shift's note and its fall can differ by one.
create or replace function private.ger_covers_fall(p_ger public.ger_reports, p_individual_id uuid, p_note_date date)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_ger.status <> 'draft'
    and p_ger.event_type in ('Fall', 'Injury', 'ER/Hospital visit')
    and (p_ger.individual_id = p_individual_id or p_individual_id = any (p_ger.linked_individual_ids))
    and p_ger.event_date between p_note_date - 1 and p_note_date + 1;
$$;

-- p_new_wording: this save is what made the note say it, so a prompt someone
-- already set aside for this note does not silence it.
create or replace function private.check_note_for_fall(p_note_id uuid, p_new_wording boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note public.shift_notes;
  v_prompt public.fall_report_prompts;
  v_same uuid;
  v_report uuid;
begin
  select * into v_note from public.shift_notes where id = p_note_id and deleted_at is null;
  if v_note.id is null or not private.says_fall_with_injury(
    v_note.summary || E'\n' || coalesce((select string_agg(s.comment, E'\n') from public.shift_note_task_scores s where s.note_id = p_note_id), '')
  ) then return; end if;

  perform private.lock_fall_prompts(v_note.individual_id);
  if exists (select 1 from public.fall_report_prompts p
             where p.note_id = p_note_id and (p.status <> 'dismissed' or not p_new_wording)) then return; end if;

  select p.id into v_same from public.fall_report_prompts p
  where p.agency_id = v_note.agency_id and p.individual_id = v_note.individual_id and p.status = 'open'
    and p.note_date between v_note.note_date - 1 and v_note.note_date + 1
  order by p.created_at limit 1;
  if v_same is null then
    select g.id into v_report from public.ger_reports g
    where g.agency_id = v_note.agency_id and private.ger_covers_fall(g, v_note.individual_id, v_note.note_date)
    order by g.submitted_at limit 1;
  end if;

  if v_same is not null or v_report is not null then
    -- Not asked again, but on the record: a second fall would look the same.
    if not exists (select 1 from public.audit_events e
                   where e.agency_id = v_note.agency_id and e.action = 'fall_prompt.same_fall' and e.target_id = p_note_id) then
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (v_note.agency_id, auth.uid(), 'fall_prompt.same_fall', 'shift_note', p_note_id,
              case when v_same is not null then 'A shift note mentions a fall that is already waiting for an event report'
                   else 'A shift note mentions a fall that already has an event report' end,
              jsonb_build_object('individual_id', v_note.individual_id, 'fall_prompt_id', v_same, 'ger_report_id', v_report));
    end if;
    return;
  end if;

  insert into public.fall_report_prompts (agency_id, individual_id, note_id, note_date, author_user_id, author_name, due_at)
  values (v_note.agency_id, v_note.individual_id, p_note_id, v_note.note_date, v_note.staff_user_id, v_note.staff_name,
          now() + make_interval(secs => (private.rule_number(v_note.agency_id, null, 'events.high_approve_hours', now()) * 3600)::double precision))
  returning * into v_prompt;
  -- The person is in the metadata, never the sentence: HR reads this feed (T535).
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_note.agency_id, auth.uid(), 'fall_prompt.opened', 'fall_prompt', v_prompt.id,
          'A shift note says someone fell and was hurt: event report asked for',
          jsonb_build_object('individual_id', v_note.individual_id, 'note_id', p_note_id));
  perform private.notify_fall_prompt(v_prompt, 'needed');
end;
$$;

-- A failure here must never lose the note itself, so it is logged and skipped.
create or replace function private.shift_notes_fall_prompt()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform private.check_note_for_fall(new.id,
    tg_op = 'UPDATE' and private.says_fall_with_injury(new.summary) and not private.says_fall_with_injury(old.summary));
  return null;
exception when others then
  raise warning 'fall prompt check failed for shift note %: %', new.id, sqlerrm;
  return null;
end;
$$;
drop trigger if exists shift_notes_fall_prompt on public.shift_notes;
create trigger shift_notes_fall_prompt
after insert or update of summary on public.shift_notes
for each row execute function private.shift_notes_fall_prompt();

-- The app saves task comments after the note, in one statement.
create or replace function private.shift_note_scores_fall_prompt()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_note uuid;
begin
  for v_note in select distinct s.note_id from saved s where btrim(s.comment) <> '' loop
    perform private.check_note_for_fall(v_note, false);
  end loop;
  return null;
exception when others then
  raise warning 'fall prompt check failed for shift note comments: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists shift_note_scores_fall_prompt_insert on public.shift_note_task_scores;
create trigger shift_note_scores_fall_prompt_insert
after insert on public.shift_note_task_scores
referencing new table as saved
for each statement execute function private.shift_note_scores_fall_prompt();
drop trigger if exists shift_note_scores_fall_prompt_update on public.shift_note_task_scores;
create trigger shift_note_scores_fall_prompt_update
after update on public.shift_note_task_scores
referencing new table as saved
for each statement execute function private.shift_note_scores_fall_prompt();

create or replace function private.ger_reports_answer_fall_prompt()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_person uuid;
  v_prompt uuid;
begin
  -- Sorted, so two reports naming the same people take the locks in one order.
  for v_person in select distinct u from unnest(new.linked_individual_ids || new.individual_id) u order by u loop
    perform private.lock_fall_prompts(v_person);
    for v_prompt in
      update public.fall_report_prompts p
      set status = 'reported', ger_report_id = new.id, closed_at = now()
      where p.agency_id = new.agency_id and p.individual_id = v_person and p.status = 'open'
        and private.ger_covers_fall(new, v_person, p.note_date)
      returning p.id
    loop
      insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
      values (new.agency_id, auth.uid(), 'fall_prompt.reported', 'fall_prompt', v_prompt,
              'The event report a shift note asked for was submitted',
              jsonb_build_object('individual_id', v_person, 'ger_report_id', new.id));
    end loop;
  end loop;
  return null;
end;
$$;
drop trigger if exists ger_reports_answer_fall_prompt on public.ger_reports;
create trigger ger_reports_answer_fall_prompt
after insert or update of status on public.ger_reports
for each row when (new.status = 'submitted')
execute function private.ger_reports_answer_fall_prompt();

-- ---------------------------------------------------------------------------
-- 4. Setting it aside.
-- ---------------------------------------------------------------------------

create or replace function public.dismiss_fall_prompt(p_prompt_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prompt public.fall_report_prompts;
  v_reason text := btrim(coalesce(p_reason, ''), E' \t\r\n');
  v_manager boolean;
begin
  select * into v_prompt from public.fall_report_prompts where id = p_prompt_id for update;
  v_manager := private.has_permission(v_prompt.agency_id, 'ger.resolve');
  if v_prompt.id is null or (select private.viewer_account())
     or not (private.can_read_individual(v_prompt.agency_id, v_prompt.individual_id)
             or private.role_key_in(v_prompt.agency_id, '{nurse}'))
     or not (v_manager or v_prompt.author_user_id is not distinct from auth.uid()) then
    raise exception 'This reminder was not found, or it is not yours to close.' using errcode = '42501';
  end if;
  if v_prompt.status <> 'open' then
    raise exception 'This reminder is already closed.' using errcode = 'P0001';
  end if;
  if v_reason = '' then
    raise exception 'Say why no event report is needed.' using errcode = 'check_violation';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Reasons are limited to 500 characters.' using errcode = 'check_violation';
  end if;
  update public.fall_report_prompts
  set status = 'dismissed', dismiss_reason = v_reason, dismissed_by = auth.uid(), closed_at = now(),
      dismissed_by_name = coalesce((select full_name from public.profiles where id = auth.uid()), '')
  where id = p_prompt_id returning * into v_prompt;
  insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)
  values (v_prompt.agency_id, auth.uid(), 'fall_prompt.dismissed', 'fall_prompt', v_prompt.id,
          'A fall in a shift note was marked as not needing an event report. The reason is on the reminder.',
          jsonb_build_object('individual_id', v_prompt.individual_id, 'note_id', v_prompt.note_id));
  if not v_manager then perform private.notify_fall_prompt(v_prompt, 'dismissed'); end if;
end;
$$;
revoke all on function public.dismiss_fall_prompt(uuid, text) from public, anon;
grant execute on function public.dismiss_fall_prompt(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Ignored: the event sweep that already runs every 15 minutes.
-- ---------------------------------------------------------------------------

create or replace function private.sweep_fall_prompts(p_agency_id uuid, p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prompt public.fall_report_prompts;
  v_count integer := 0;
begin
  for v_prompt in
    select * from public.fall_report_prompts where agency_id = p_agency_id and status = 'open' and due_at < p_now
  loop
    if private.notify_fall_prompt(v_prompt, 'overdue') > 0 then
      insert into public.audit_events (agency_id, action, target_type, target_id, detail, metadata)
      values (p_agency_id, 'fall_prompt.overdue', 'fall_prompt', v_prompt.id,
              'No event report was submitted in time for a fall in a shift note: managers told',
              jsonb_build_object('individual_id', v_prompt.individual_id));
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- 20261204235000's function with one line added. Its schedule is unchanged.
create or replace function private.sweep_all_event_deadlines()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare a record;
begin
  for a in select id from public.agencies where status = 'active' loop
    perform private.sweep_event_deadlines(a.id);
    perform private.sweep_fall_prompts(a.id);
  end loop;
end;
$$;

revoke all on function private.says_fall_with_injury(text) from public, anon, authenticated;
revoke all on function private.notify_fall_prompt(public.fall_report_prompts, text) from public, anon, authenticated;
revoke all on function private.lock_fall_prompts(uuid) from public, anon, authenticated;
revoke all on function private.ger_covers_fall(public.ger_reports, uuid, date) from public, anon, authenticated;
revoke all on function private.check_note_for_fall(uuid, boolean) from public, anon, authenticated;
revoke all on function private.shift_notes_fall_prompt() from public, anon, authenticated;
revoke all on function private.shift_note_scores_fall_prompt() from public, anon, authenticated;
revoke all on function private.ger_reports_answer_fall_prompt() from public, anon, authenticated;
revoke all on function private.sweep_fall_prompts(uuid, timestamptz) from public, anon, authenticated;
revoke all on function private.sweep_all_event_deadlines() from public, anon, authenticated;

commit;
