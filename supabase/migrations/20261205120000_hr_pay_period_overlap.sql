-- Keep existing periods intact. Serialize date writes per agency so concurrent
-- requests cannot both pass the overlap check. The guard row is written so
-- transactions with a fixed snapshot fail with a serialization error on a race.
create table private.hr_pay_period_write_guards (
  agency_id uuid primary key references public.agencies (id) on delete cascade
);
revoke all on private.hr_pay_period_write_guards from public, anon, authenticated;

create index hr_pay_periods_agency_starts_on_idx
  on public.hr_pay_periods (agency_id, starts_on);

create function private.reject_hr_pay_period_overlap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  conflict public.hr_pay_periods%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (new.agency_id, new.starts_on, new.ends_on) =
       (old.agency_id, old.starts_on, old.ends_on) then
      return null;
    end if;
  end if;

  insert into private.hr_pay_period_write_guards (agency_id)
  values (new.agency_id)
  on conflict (agency_id) do update set agency_id = excluded.agency_id;

  select p.* into conflict
  from public.hr_pay_periods p
  where p.agency_id = new.agency_id
    and p.id <> new.id
    and p.starts_on <= new.ends_on
    and p.ends_on >= new.starts_on
  order by p.starts_on, p.ends_on, p.id
  limit 1;

  if found then
    raise exception using
      errcode = '23P01',
      message = format('This range overlaps the %s pay period (%s to %s).',
        conflict.status, to_char(conflict.starts_on, 'YYYY-MM-DD'),
        to_char(conflict.ends_on, 'YYYY-MM-DD'));
  end if;
  return null;
end;
$$;

revoke all on function private.reject_hr_pay_period_overlap() from public, anon, authenticated;

-- AFTER allows the table's date order and RLS checks to run first.
create trigger hr_pay_periods_reject_overlap
after insert or update of agency_id, starts_on, ends_on on public.hr_pay_periods
for each row execute function private.reject_hr_pay_period_overlap();
