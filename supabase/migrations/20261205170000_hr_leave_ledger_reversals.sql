-- ----------------------------------------------------------------------------
-- H-04 (HR simulation, Phase 1 — verified live 2026-12-04): the leave ledger
-- enforced ONE entry per staff / leave type / period with a duplicate-key
-- error, so a mistaken entry could never be corrected (a +1h test
-- adjustment stayed stuck as evidence).
--
-- The ledger becomes strictly APPEND-ONLY with reversing entries:
--   1. A mistaken entry is corrected by posting a REVERSING entry that names
--      its original (reverses_entry_id), carries the actor (created_by),
--      the timestamp (created_at) and the reason (note). The original is
--      never edited or deleted.
--   2. Balances are computed from the full entry chain: the stored running
--      balance is recomputed here at insert from every prior entry, and the
--      app sums every entry's movement (accrued - used + adjustment).
--   3. The one-per-period unique key is dropped. Genuine duplicates are
--      still refused by a per-agency SUBMISSION KEY (one form submission,
--      one time-off debit / restore, one carryover per staff/type/boundary)
--      and by ONE reversal per original. A correction references its
--      original, so it is never mistaken for a duplicate.
--   4. A reversal of a reversal, a second reversal of the same entry, a
--      reversal that does not exactly undo its original, or one without a
--      reason is refused. UPDATE is refused outright (append-only), except
--      the pay_period_id → null the pay-period foreign key performs.
-- ----------------------------------------------------------------------------

-- 1. Columns ----------------------------------------------------------------

alter table public.hr_accrual_ledger
  add column if not exists reverses_entry_id uuid,
  add column if not exists created_by uuid default auth.uid(),
  add column if not exists submission_key text;

-- A reversal points at an entry of the SAME agency; deleting the original
-- (only ever via an agency / profile cascade) takes its reversal with it.
alter table public.hr_accrual_ledger
  drop constraint if exists hr_accrual_ledger_reverses_entry_fkey;
alter table public.hr_accrual_ledger
  add constraint hr_accrual_ledger_reverses_entry_fkey
  foreign key (reverses_entry_id, agency_id)
  references public.hr_accrual_ledger (id, agency_id) on delete cascade;

alter table public.hr_accrual_ledger
  drop constraint if exists hr_accrual_ledger_not_self_reversal;
alter table public.hr_accrual_ledger
  add constraint hr_accrual_ledger_not_self_reversal
  check (reverses_entry_id is null or reverses_entry_id <> id);

-- 2. Drop the one-entry-per-period key -------------------------------------

do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.hr_accrual_ledger'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(c.conkey) k
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k
      ) = array['agency_id', 'leave_type', 'period_start', 'staff_id']
  loop
    execute format('alter table public.hr_accrual_ledger drop constraint %I', v_name);
  end loop;
end;
$$;

-- 3. Backfill submission keys on existing rows (before the append-only
--    guard exists) so re-running a carryover or re-posting a time-off
--    debit/restore that already landed is still a duplicate.

with keyed as (
  select
    l.id,
    case
      when l.note ~ '^time-off restored [0-9a-f-]{36}$'
        then 'time-off:' || substring(l.note from '[0-9a-f-]{36}$') || ':restore'
      when l.note ~ '^time-off [0-9a-f-]{36}$'
        then 'time-off:' || substring(l.note from '[0-9a-f-]{36}$') || ':debit'
      when l.note ~ '^carryover [0-9]{4}$'
        then 'carryover:' || l.staff_id || ':' || l.leave_type || ':' || l.period_start
    end as key,
    l.agency_id,
    l.created_at
  from public.hr_accrual_ledger l
  where l.submission_key is null
),
ranked as (
  select
    id,
    key,
    row_number() over (partition by agency_id, key order by created_at, id) as rn
  from keyed
  where key is not null
)
update public.hr_accrual_ledger l
set submission_key = r.key
from ranked r
where l.id = r.id
  and r.rn = 1;

-- 4. Duplicate guards -------------------------------------------------------

create unique index if not exists hr_accrual_ledger_submission_key_idx
  on public.hr_accrual_ledger (agency_id, submission_key)
  where submission_key is not null;

create unique index if not exists hr_accrual_ledger_one_reversal_idx
  on public.hr_accrual_ledger (reverses_entry_id)
  where reverses_entry_id is not null;

create index if not exists hr_accrual_ledger_chain_idx
  on public.hr_accrual_ledger (agency_id, staff_id, leave_type, period_start, created_at);

-- 5. Insert: validate reversals, stamp the actor, compute the chain balance.

create or replace function private.hr_accrual_ledger_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_original public.hr_accrual_ledger%rowtype;
  v_chain numeric;
begin
  -- The actor is whoever is signed in; system rows (service role / jobs)
  -- keep whatever they supplied (normally null).
  if auth.uid() is not null then
    new.created_by := auth.uid();
  end if;

  -- Serialise posts per staff + leave type so the chain balance (and the
  -- "already reversed" check) cannot race.
  perform pg_advisory_xact_lock(
    hashtext('hr_accrual_ledger:' || new.agency_id::text || ':' || new.staff_id::text || ':' || new.leave_type)
  );

  if new.reverses_entry_id is not null then
    select * into v_original
    from public.hr_accrual_ledger
    where id = new.reverses_entry_id
      and agency_id = new.agency_id;
    if not found then
      raise exception 'The ledger entry being reversed was not found.'
        using errcode = '23503';
    end if;
    if v_original.reverses_entry_id is not null then
      raise exception 'A reversing entry cannot itself be reversed — post a new entry instead.'
        using errcode = '23514';
    end if;
    if exists (
      select 1 from public.hr_accrual_ledger
      where reverses_entry_id = new.reverses_entry_id
    ) then
      raise exception 'This entry has already been reversed. Each entry can be reversed once.'
        using errcode = '23505';
    end if;
    if v_original.staff_id <> new.staff_id or v_original.leave_type <> new.leave_type then
      raise exception 'A reversal must be for the same employee and leave type as its original.'
        using errcode = '23514';
    end if;
    if new.accrued <> 0
       or new.used <> 0
       or new.adjustment <> -(v_original.accrued - v_original.used + v_original.adjustment) then
      raise exception 'A reversal must exactly undo its original entry.'
        using errcode = '23514';
    end if;
    if nullif(btrim(coalesce(new.note, '')), '') is null then
      raise exception 'Say why this entry is being reversed — the reason is recorded on the ledger.'
        using errcode = '23514';
    end if;
    -- Booked to the original's period so period sums correct too.
    new.period_start := v_original.period_start;
    new.pay_period_id := v_original.pay_period_id;
  end if;

  select coalesce(sum(l.accrued - l.used + l.adjustment), 0)
  into v_chain
  from public.hr_accrual_ledger l
  where l.agency_id = new.agency_id
    and l.staff_id = new.staff_id
    and l.leave_type = new.leave_type;

  new.balance := v_chain + new.accrued - new.used + new.adjustment;
  return new;
end;
$$;

revoke all on function private.hr_accrual_ledger_before_insert() from public;

drop trigger if exists hr_accrual_ledger_before_insert on public.hr_accrual_ledger;
create trigger hr_accrual_ledger_before_insert
before insert on public.hr_accrual_ledger
for each row execute function private.hr_accrual_ledger_before_insert();

-- 6. Append-only: no edits ---------------------------------------------------

create or replace function private.hr_accrual_ledger_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- The only change let through is the pay-period foreign key's ON DELETE
  -- SET NULL. That composite key nulls BOTH pay_period_id and agency_id,
  -- so the NOT NULL on agency_id still refuses it exactly as before this
  -- migration — this guard does not change that behaviour.
  if new.pay_period_id is null
     and old.pay_period_id is not null
     and (to_jsonb(new) - 'pay_period_id' - 'agency_id')
       = (to_jsonb(old) - 'pay_period_id' - 'agency_id') then
    return new;
  end if;
  raise exception 'The leave ledger is append-only — post a reversing entry instead of editing an entry.'
    using errcode = '55000';
end;
$$;

revoke all on function private.hr_accrual_ledger_append_only() from public;

drop trigger if exists hr_accrual_ledger_append_only on public.hr_accrual_ledger;
create trigger hr_accrual_ledger_append_only
before update on public.hr_accrual_ledger
for each row execute function private.hr_accrual_ledger_append_only();

-- No client path edits entries any more.
drop policy if exists hr_accrual_ledger_update on public.hr_accrual_ledger;

comment on column public.hr_accrual_ledger.balance is
  'Running balance at posting (recomputed from the full entry chain on insert). Informational: current balances are the sum of every entry''s movement.';
comment on column public.hr_accrual_ledger.reverses_entry_id is
  'H-04: on a reversing entry, the original it undoes (one reversal per original; a reversal cannot be reversed).';
comment on column public.hr_accrual_ledger.created_by is
  'Who posted the entry (auth.uid() at insert; null on system rows and rows from before 2026-12-05).';
comment on column public.hr_accrual_ledger.submission_key is
  'Duplicate-submission key, unique per agency: a retried submission reuses its key and is refused.';

-- 7. Carryover: balance from the chain, duplicate guard by submission key.

create or replace function public.apply_accrual_carryover(
  p_agency_id uuid,
  p_as_of date default (now() at time zone 'America/Chicago')::date
)
returns table (
  staff_id uuid,
  leave_type text,
  carried numeric,
  forfeited numeric
)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_year int := extract(year from p_as_of)::int;
  v_cal_boundary date := make_date(v_year, 1, 1);
  v_boundary date;
  v_anchor date;
  v_anniversary date;
  v_m int;
  v_d int;
  v_leap boolean := (v_year % 4 = 0) and (v_year % 100 <> 0 or v_year % 400 = 0);
  v_balance numeric;
  v_carried numeric;
  v_forfeited numeric;
begin
  -- Staff + leave types covered by an active policy as of the run date.
  for r in
    select distinct
      l.staff_id,
      l.leave_type,
      p.carryover_cap_hours,
      p.carryover_basis
    from public.hr_accrual_ledger l
    join public.hr_accrual_policies p
      on p.agency_id = l.agency_id
     and p.leave_type = l.leave_type
     and p.active
     and p.effective_from <= p_as_of
     and (p.effective_to is null or p.effective_to >= p_as_of)
    where l.agency_id = p_agency_id
  loop
    if r.carryover_basis = 'anniversary' then
      -- profiles carries no hire-date column, so anchor the anniversary year
      -- to this staff member's earliest ledger period_start for the leave
      -- type.
      select min(l2.period_start) into v_anchor
      from public.hr_accrual_ledger l2
      where l2.agency_id = p_agency_id
        and l2.staff_id = r.staff_id
        and l2.leave_type = r.leave_type;
      v_m := extract(month from v_anchor)::int;
      v_d := extract(day from v_anchor)::int;
      if v_m = 2 and v_d = 29 and not v_leap then
        v_d := 28;
      end if;
      v_anniversary := make_date(v_year, v_m, v_d);
      if v_anniversary > p_as_of then
        v_anniversary := (v_anniversary - interval '1 year')::date;
      end if;
      v_boundary := v_anniversary;
    else
      v_boundary := v_cal_boundary;
    end if;

    -- H-04: the balance before the boundary is the sum of every entry in
    -- the chain before it — originals and reversals alike.
    select sum(l3.accrued - l3.used + l3.adjustment) into v_balance
    from public.hr_accrual_ledger l3
    where l3.agency_id = p_agency_id
      and l3.staff_id = r.staff_id
      and l3.leave_type = r.leave_type
      and l3.period_start < v_boundary;

    if v_balance is null or v_balance <= 0 then
      continue;
    end if;

    v_carried := least(v_balance, r.carryover_cap_hours);
    v_forfeited := greatest(v_balance - r.carryover_cap_hours, 0);

    insert into public.hr_accrual_ledger
      (agency_id, staff_id, pay_period_id, period_start, leave_type,
       accrued, used, adjustment, balance, note, submission_key)
    values
      (p_agency_id, r.staff_id, null, v_boundary, r.leave_type,
       0, 0, v_carried - v_balance, v_carried,
       'carryover ' || extract(year from v_boundary)::int,
       'carryover:' || r.staff_id || ':' || r.leave_type || ':' || v_boundary)
    on conflict (agency_id, submission_key) where submission_key is not null
    do nothing;

    if found then
      staff_id := r.staff_id;
      leave_type := r.leave_type;
      carried := v_carried;
      forfeited := v_forfeited;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.apply_accrual_carryover(uuid, date) from public;
grant execute on function public.apply_accrual_carryover(uuid, date) to authenticated;
