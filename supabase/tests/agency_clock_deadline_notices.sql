-- Deadline notices read the agency's own clock: an overdue event report, and
-- the last day to dispute a lateness point. When anything is due does not move.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(21);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- The fixtures are older than the points ledger.
create or replace function private.lateness_started_at() returns timestamptz language sql immutable as $$select '2020-01-01'::timestamptz$$;

-- 1 Mountain, 2 Central, 3 none set, 4 not a time zone.
insert into agencies (id, name, agency_code, state_code, status, timezone) values
 ('a7950000-0000-0000-0000-000000000001','Mountain agency','CLKM-MO','MO','active','America/Denver'),
 ('a7950000-0000-0000-0000-000000000002','Central agency','CLKC-MO','MO','active','America/Chicago'),
 ('a7950000-0000-0000-0000-000000000003','Unset agency','CLKU-MO','MO','active',null),
 ('a7950000-0000-0000-0000-000000000004','Odd agency','CLKO-MO','MO','active','Not/AZone');
insert into programs (id,agency_id,name) select ('b7950000-0000-0000-0000-00000000000'||n)::uuid, ('a7950000-0000-0000-0000-00000000000'||n)::uuid, 'Program' from generate_series(1,4) n;
insert into sites (id,agency_id,program_id,name) select ('c7950000-0000-0000-0000-00000000000'||n)::uuid, ('a7950000-0000-0000-0000-00000000000'||n)::uuid, ('b7950000-0000-0000-0000-00000000000'||n)::uuid, 'Home' from generate_series(1,4) n;
-- For each agency: an administrator (1n) and a DSP (2n).
insert into auth.users (id,email) select ('d7950000-0000-0000-0000-0000000000'||r||n)::uuid, 'clock'||r||n||'@example.invalid' from generate_series(1,2) r, generate_series(1,4) n;
update profiles set active = true, must_change_password = false, home_agency_id = ('a7950000-0000-0000-0000-00000000000'||right(id::text,1))::uuid where id::text like 'd7950000-%';
insert into memberships (agency_id,user_id,role,role_key,site_id)
 select ('a7950000-0000-0000-0000-00000000000'||n)::uuid, ('d7950000-0000-0000-0000-00000000001'||n)::uuid, 'administrator'::app_role, 'administrator', null::uuid from generate_series(1,4) n
 union all select ('a7950000-0000-0000-0000-00000000000'||n)::uuid, ('d7950000-0000-0000-0000-00000000002'||n)::uuid, 'dsp'::app_role, 'dsp', ('c7950000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,4) n;
select provision_agency_roles(('a7950000-0000-0000-0000-00000000000'||n)::uuid) from generate_series(1,4) n;
insert into individuals (id,agency_id,site_id,full_name,date_of_birth) select ('e7950000-0000-0000-0000-00000000000'||n)::uuid, ('a7950000-0000-0000-0000-00000000000'||n)::uuid, ('c7950000-0000-0000-0000-00000000000'||n)::uuid, 'Person', '1980-01-01' from generate_series(1,4) n;
insert into ger_reports (id,agency_id,site_id,individual_id,event_date,event_type,severity,description,immediate_actions,witnesses,created_by_user_id)
 select ('f7950000-0000-0000-0000-00000000000'||n)::uuid, ('a7950000-0000-0000-0000-00000000000'||n)::uuid, ('c7950000-0000-0000-0000-00000000000'||n)::uuid, ('e7950000-0000-0000-0000-00000000000'||n)::uuid,
        '2026-12-24', 'Fall', 'High', 'Fell.', 'Ice', 'None', ('d7950000-0000-0000-0000-00000000002'||n)::uuid from generate_series(1,4) n;
-- One missed clock each, at the same instant. A trigger writes the clocks.
alter table ger_reports disable trigger user;
update ger_reports set status = 'submitted', submitted_at = '2026-12-24 06:30+00', approve_due_at = '2026-12-25 06:30+00',
  follow_up_due_at = '2099-01-01', close_due_at = '2099-01-01', resolution_due_on = '2026-12-20' where id::text like 'f7950000-%';
alter table ger_reports enable trigger user;

create function pg_temp.agency(n int) returns uuid language sql as $$ select ('a7950000-0000-0000-0000-00000000000'||n)::uuid $$;
create function pg_temp.body(n int, p_key text) returns text language sql as $$
  select string_agg(distinct body, ' | ') from public.notifications where agency_id = pg_temp.agency(n) and dedupe_key like p_key $$;

-- 1. The deadline is an instant: the zone neither brings it forward nor back.
select is(private.sweep_event_deadlines(pg_temp.agency(n), '2026-12-25 06:29+00'), 0, 'not overdue a minute before, agency ' || n) from generate_series(1,2) n;
select is((select count(*) from notifications where agency_id = pg_temp.agency(n)), 0::bigint, 'and nobody is told, agency ' || n) from generate_series(1,2) n;
select cmp_ok(private.sweep_event_deadlines(pg_temp.agency(n), '2026-12-25 06:31+00'), '>', 0, 'overdue a minute after, agency ' || n) from generate_series(1,4) n;

select is(pg_temp.body(1, 'incident.deadline:%:approve:%'), 'Person: the High event report (Fall) was due Dec 24, 11:30 PM Mountain time.', 'a Mountain agency reads its own time, and the zone is named');
select is(pg_temp.body(n, 'incident.deadline:%:approve:%'), 'Person: the High event report (Fall) was due Dec 25, 12:30 AM.',
  (array['', 'Central is unchanged', 'none set reads Central', 'an unknown zone reads Central'])[n]) from generate_series(2,4) n;
-- A picked due date is a calendar day already.
select private.notify_ger_deadline(g, 'due_date', null) from ger_reports g where g.id = 'f7950000-0000-0000-0000-000000000001';
select is(pg_temp.body(1, 'incident.followup:ger:%'), 'Person: the High event report (Fall) was due Dec 20.', 'a picked due date does not shift');

-- 2. The last day to dispute a point.
create function pg_temp.fix_window() returns trigger language plpgsql as $$ begin new.dispute_until := '2098-12-26 06:30+00'; return new; end $$;
create trigger clock_fix_window before insert on lateness_events for each row execute function pg_temp.fix_window();
select private.post_lateness(pg_temp.agency(n), ('d7950000-0000-0000-0000-00000000002'||n)::uuid, ('c7950000-0000-0000-0000-00000000000'||n)::uuid,
  'late_note', now(), 'clock:' || n, 'Late note', 'A note was late.', 'accountability.warning') from generate_series(1,4) n;
create function pg_temp.point(n int) returns text language sql as $$
  select body from public.notifications where agency_id = pg_temp.agency(n) and title = 'Late note' $$;
select matches(pg_temp.point(1), 'You can dispute it until Dec 25\.$', 'a Mountain agency reads its own last day');
select matches(pg_temp.point(n), 'You can dispute it until Dec 26\.$', 'Central, unset and unknown read the Central day, agency ' || n) from generate_series(2,4) n;

-- 3. Internal functions stay internal.
select is(has_function_privilege(r, f, 'execute'), false, r || ' cannot call ' || f)
from (values ('authenticated', 'private.agency_clock_time(uuid, timestamptz)'), ('authenticated', 'private.agency_clock_day(uuid, timestamptz)'),
             ('anon', 'private.agency_clock_time(uuid, timestamptz)'), ('anon', 'private.agency_clock_day(uuid, timestamptz)')) v(r, f);

select * from finish();
rollback;
