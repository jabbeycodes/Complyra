begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

-- Audit S6: every public table that carries an individual_id or site_id must
-- have a SELECT (or ALL) policy that limits rows to the caller's homes or
-- Individuals. Agency membership alone is not enough: that is how
-- isp_programs leaked every Individual's goals to every staff member
-- (fixed in 20261201110000).
--
-- A table may skip site scoping only by being listed below WITH A REASON.
-- Adding a table here is a decision someone has to defend in review.

create temp table scope_exempt (table_name text primary key, reason text not null) on commit drop;
insert into scope_exempt values
  ('hr_kiosk_audit',  'Kiosk PIN audit; readable only with hub.manage_pay_settings (HR/PM/admin).'),
  ('hr_kiosk_tokens', 'Stores token hashes only; staff need the site list to use a kiosk.'),
  ('lateness_events', 'Staff points; readable only by the staff member and their performance chain. Not a care record.'),
  ('hr_shifts',       'Staff schedule, visible agency-wide by design for swaps and open shifts. Not a care record.'),
  ('rule_values',     'Agency rule settings, not care records.'),
  ('intake_drafts', 'D62: pre-admission Intake drafts, not care records. No client access at all (every privilege revoked, no permissive policy); read and written only through the security-definer intake RPCs, which apply private.can_read_site to a draft''s site.'),
  ('staff_assignment_history', 'D68: removed staff assignments. No client access at all (every privilege revoked, no permissive policy); written only by the staff_assignments archive trigger. People see assignment history through the Activity log.'),
  ('hr_time_exception_acks', 'Time exception system: acknowledgments of time exceptions, not care records. No client access at all (every privilege revoked, no permissive policy); read only through the security-definer list_time_exceptions(), which applies private.time_exception_in_scope (the can_read_site house rule) to every row, and written only by acknowledge_time_exception() and the hr_punches resolve trigger.');

-- Functions that bound rows to a site, an Individual, or the caller.
create temp view scope_gaps as
with scoped_tables as (
  select c.relname::text as table_name
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'
    and exists (
      select 1 from information_schema.columns col
      where col.table_schema = 'public'
        and col.table_name = c.relname
        and col.column_name in ('individual_id', 'site_id')
    )
),
policy_text as (
  select tablename::text as table_name,
         string_agg(coalesce(qual, '') || ' ' || coalesce(with_check, ''), ' ') as txt
  from pg_policies
  where schemaname = 'public' and cmd in ('SELECT', 'ALL')
  group by tablename
)
select s.table_name
from scoped_tables s
left join policy_text p on p.table_name = s.table_name
where coalesce(p.txt, '') !~ (
  '(can_read_individual|can_read_site|has_site|dsp_works_at_site|works_at_site'
  || '|is_thread_participant|corrective_action_in_scope|can_see_open_shift'
  || '|hr_scope_site|auth\.uid\(\))'
)
and s.table_name not in (select table_name from scope_exempt);

select is(
  (select coalesce(string_agg(table_name, ', ' order by table_name), '') from scope_gaps),
  '',
  'Every table with individual_id or site_id has a site/Individual-scoped read policy (or a written exemption)'
);

-- An exemption for a table that no longer needs one should be removed.
select is(
  (select coalesce(string_agg(e.table_name, ', ' order by e.table_name), '')
   from scope_exempt e
   where not exists (
     select 1 from information_schema.columns col
     where col.table_schema = 'public' and col.table_name = e.table_name
       and col.column_name in ('individual_id', 'site_id'))),
  '',
  'Every exemption still names a real table with individual_id or site_id'
);

select * from finish();
rollback;
