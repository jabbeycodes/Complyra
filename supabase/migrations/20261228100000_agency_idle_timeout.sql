-- No row means the application default (30 minutes). An explicit NULL disables logoff.
create table if not exists public.agency_idle_timeout (
  agency_id uuid primary key references public.agencies(id) on delete cascade,
  timeout_minutes integer check (timeout_minutes between 5 and 1440)
);

alter table public.agency_idle_timeout enable row level security;
revoke all on public.agency_idle_timeout from anon, authenticated;
grant select, insert, update on public.agency_idle_timeout to authenticated;

drop policy if exists idle_timeout_read on public.agency_idle_timeout;
create policy idle_timeout_read on public.agency_idle_timeout
  for select to authenticated
  using ((select (private.membership_current(agency_id)).user_id) is not null);

drop policy if exists idle_timeout_insert on public.agency_idle_timeout;
create policy idle_timeout_insert on public.agency_idle_timeout
  for insert to authenticated
  with check ((select private.has_agency(agency_id)) and (select private.role_key_in(agency_id, array['administrator'])));

drop policy if exists idle_timeout_update on public.agency_idle_timeout;
create policy idle_timeout_update on public.agency_idle_timeout
  for update to authenticated
  using ((select private.has_agency(agency_id)) and (select private.role_key_in(agency_id, array['administrator'])))
  with check ((select private.has_agency(agency_id)) and (select private.role_key_in(agency_id, array['administrator'])));

-- New table: keep read-only family accounts out, like every other table.
select private.apply_viewer_guard_all();
