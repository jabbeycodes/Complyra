-- T94 — SAFETY-CRITICAL: allergy check on medication orders + draft discard.
--
-- Verified failure (partner retest, 2026-12-06): an Individual whose chart
-- carried an ACTIVE allergy to a named antibiotic could be ordered that exact
-- drug with no warning and no block, and the draft — one click from
-- activation — had no way to be removed.
--
-- This migration is the data-layer half of the fix (the app checks first;
-- the database is the backstop a direct write cannot skip):
--
--   1. private.medication_allergy_rules() / _tokens() / _in_class() /
--      _conflicts(): the SAME match rule as src/data/medicationAllergy.ts
--      (the rules JSON below is checked against the TypeScript constant by
--      medicationAllergy.test.ts). The chart allergy list is
--      individual_profiles.profile -> 'allergies' (allergen / reaction /
--      status; anything not 'resolved' is active, as in normalizeAllergies).
--   2. medication_orders gains an allergy override record
--      (allergy_override_reason / _by / _by_name / _at / _allergens) and a
--      discard record (discarded_by / _by_name / _at, discard_reason), and a
--      new terminal status 'discarded'.
--   3. The workflow trigger now:
--        * refuses draft -> active when the order's medication matches an
--          active chart allergy AT THAT MOMENT unless the same write records
--          an override (reason, by = the signed-in user, at, and every
--          matched allergen) — so a draft written before the allergy was
--          recorded is still caught;
--        * allows draft -> discarded (recorded against the signed-in user;
--          nothing else may change; a discarded order never links a MAR
--          medication and can never be activated);
--        * treats the override and discard records as lifecycle history:
--          they cannot be written or rewritten outside those transitions.
--   4. The insert policy keeps a fresh draft free of override / discard
--      state.
--
-- Orders are still never hard-deleted (no DELETE grant): a discarded draft
-- stays on the chart as audit history, and the Activity log carries who /
-- when / why. Idempotent: columns use IF NOT EXISTS, the status constraint
-- is dropped by lookup and re-added, functions are CREATE OR REPLACE, and
-- the policy is dropped before it is re-created.

begin;

-- 1. Columns ----------------------------------------------------------------

alter table public.medication_orders
  add column if not exists allergy_override_reason text not null default '',
  add column if not exists allergy_override_by uuid references public.profiles (id) on delete set null,
  add column if not exists allergy_override_by_name text not null default '',
  add column if not exists allergy_override_at timestamptz,
  add column if not exists allergy_override_allergens text[] not null default '{}',
  add column if not exists discarded_by uuid references public.profiles (id) on delete set null,
  add column if not exists discarded_by_name text not null default '',
  add column if not exists discarded_at timestamptz,
  add column if not exists discard_reason text not null default '';

do $$
declare cname text;
begin
  for cname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'medication_orders'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table public.medication_orders drop constraint %I', cname);
  end loop;
end $$;

alter table public.medication_orders
  add constraint medication_orders_status_check
  check (status in ('draft', 'active', 'discontinued', 'discarded'));

-- 2. Allergy match rule (mirror of src/data/medicationAllergy.ts) ------------

create or replace function private.medication_allergy_rules()
returns jsonb
language sql
immutable
as $fn$
  select $rules$
{
  "stopwords": [
    "a",
    "acetate",
    "all",
    "allergic",
    "allergies",
    "allergy",
    "and",
    "any",
    "cap",
    "caps",
    "capsule",
    "capsules",
    "chewable",
    "class",
    "cream",
    "delayed",
    "derivative",
    "derivatives",
    "dr",
    "drug",
    "drugs",
    "er",
    "extended",
    "family",
    "g",
    "gel",
    "hcl",
    "hydrochloride",
    "injection",
    "intolerance",
    "iv",
    "la",
    "mcg",
    "medication",
    "medications",
    "meds",
    "mg",
    "ml",
    "of",
    "ointment",
    "oral",
    "phosphate",
    "plus",
    "po",
    "potassium",
    "release",
    "sodium",
    "solution",
    "sr",
    "sulfate",
    "susp",
    "suspension",
    "tab",
    "tablet",
    "tablets",
    "tabs",
    "the",
    "to",
    "topical",
    "trihydrate",
    "unit",
    "units",
    "v",
    "vk",
    "with",
    "xl",
    "xr"
  ],
  "aliases": {
    "advil": [
      "ibuprofen"
    ],
    "aleve": [
      "naproxen"
    ],
    "amoxil": [
      "amoxicillin"
    ],
    "asa": [
      "aspirin"
    ],
    "augmentin": [
      "amoxicillin",
      "clavulanate"
    ],
    "bactrim": [
      "sulfamethoxazole",
      "trimethoprim"
    ],
    "biaxin": [
      "clarithromycin"
    ],
    "celebrex": [
      "celecoxib"
    ],
    "cipro": [
      "ciprofloxacin"
    ],
    "coumadin": [
      "warfarin"
    ],
    "depakote": [
      "valproate"
    ],
    "dilantin": [
      "phenytoin"
    ],
    "keflex": [
      "cephalexin"
    ],
    "lamictal": [
      "lamotrigine"
    ],
    "levaquin": [
      "levofloxacin"
    ],
    "macrobid": [
      "nitrofurantoin"
    ],
    "motrin": [
      "ibuprofen"
    ],
    "naprosyn": [
      "naproxen"
    ],
    "percocet": [
      "oxycodone",
      "acetaminophen"
    ],
    "rocephin": [
      "ceftriaxone"
    ],
    "septra": [
      "sulfamethoxazole",
      "trimethoprim"
    ],
    "tegretol": [
      "carbamazepine"
    ],
    "tylenol": [
      "acetaminophen"
    ],
    "vicodin": [
      "hydrocodone",
      "acetaminophen"
    ],
    "zithromax": [
      "azithromycin"
    ]
  },
  "classes": [
    {
      "key": "penicillin",
      "label": "penicillin-class antibiotic",
      "keywords": [
        "penicillin",
        "penicillins",
        "pcn"
      ],
      "members": [
        "amoxicillin",
        "ampicillin",
        "dicloxacillin",
        "nafcillin",
        "oxacillin",
        "penicillin",
        "piperacillin"
      ],
      "suffixes": [
        "cillin"
      ],
      "prefixes": []
    },
    {
      "key": "cephalosporin",
      "label": "cephalosporin antibiotic",
      "keywords": [
        "cephalosporin",
        "cephalosporins"
      ],
      "members": [
        "cefazolin",
        "cefdinir",
        "cefepime",
        "cefuroxime",
        "ceftriaxone",
        "cephalexin"
      ],
      "suffixes": [],
      "prefixes": [
        "cef",
        "ceph"
      ]
    },
    {
      "key": "sulfonamide",
      "label": "sulfonamide (sulfa) antibiotic",
      "keywords": [
        "sulfa",
        "sulfas",
        "sulfonamide",
        "sulfonamides"
      ],
      "members": [
        "sulfadiazine",
        "sulfamethoxazole",
        "sulfasalazine",
        "sulfisoxazole"
      ],
      "suffixes": [],
      "prefixes": []
    },
    {
      "key": "fluoroquinolone",
      "label": "fluoroquinolone antibiotic",
      "keywords": [
        "fluoroquinolone",
        "fluoroquinolones",
        "quinolone",
        "quinolones"
      ],
      "members": [
        "ciprofloxacin",
        "levofloxacin",
        "moxifloxacin",
        "ofloxacin"
      ],
      "suffixes": [
        "floxacin"
      ],
      "prefixes": []
    },
    {
      "key": "macrolide",
      "label": "macrolide antibiotic",
      "keywords": [
        "macrolide",
        "macrolides"
      ],
      "members": [
        "azithromycin",
        "clarithromycin",
        "erythromycin"
      ],
      "suffixes": [
        "thromycin"
      ],
      "prefixes": []
    },
    {
      "key": "tetracycline",
      "label": "tetracycline antibiotic",
      "keywords": [
        "tetracycline",
        "tetracyclines"
      ],
      "members": [
        "doxycycline",
        "minocycline",
        "tetracycline"
      ],
      "suffixes": [
        "cycline"
      ],
      "prefixes": []
    },
    {
      "key": "nsaid",
      "label": "NSAID pain reliever",
      "keywords": [
        "nsaid",
        "nsaids"
      ],
      "members": [
        "aspirin",
        "celecoxib",
        "diclofenac",
        "etodolac",
        "ibuprofen",
        "indomethacin",
        "ketorolac",
        "meloxicam",
        "nabumetone",
        "naproxen",
        "piroxicam"
      ],
      "suffixes": [],
      "prefixes": []
    },
    {
      "key": "opioid",
      "label": "opioid",
      "keywords": [
        "narcotic",
        "narcotics",
        "opiate",
        "opiates",
        "opioid",
        "opioids"
      ],
      "members": [
        "buprenorphine",
        "codeine",
        "fentanyl",
        "hydrocodone",
        "hydromorphone",
        "methadone",
        "morphine",
        "oxycodone",
        "tapentadol",
        "tramadol"
      ],
      "suffixes": [],
      "prefixes": []
    },
    {
      "key": "ace_inhibitor",
      "label": "ACE inhibitor",
      "keywords": [],
      "members": [
        "benazepril",
        "captopril",
        "enalapril",
        "fosinopril",
        "lisinopril",
        "quinapril",
        "ramipril"
      ],
      "suffixes": [
        "pril"
      ],
      "prefixes": []
    }
  ]
}
$rules$::jsonb
$fn$;

-- Lower-case word tokens, filler / dose / salt words dropped, brand names
-- expanded to their generics (allergyTokens in the TypeScript).
create or replace function private.medication_allergy_tokens(p_text text, p_rules jsonb)
returns text[]
language sql
immutable
as $fn$
  with raw as (
    select t
    from regexp_split_to_table(lower(coalesce(p_text, '')), '[^a-z0-9]+') as t
    where t <> ''
      and not ((p_rules -> 'stopwords') ? t)
  )
  select coalesce(array_agg(distinct x), '{}'::text[])
  from (
    select t as x from raw
    union
    select jsonb_array_elements_text(p_rules -> 'aliases' -> t)
    from raw
    where (p_rules -> 'aliases') ? t
  ) s
$fn$;

-- Class membership: listed member, or a class-only stem (tokenInClass).
create or replace function private.medication_allergy_in_class(p_token text, p_class jsonb)
returns boolean
language sql
immutable
as $fn$
  select ((p_class -> 'members') ? p_token)
    or exists (
      select 1 from jsonb_array_elements_text(p_class -> 'suffixes') s
      where length(p_token) > length(s) and right(p_token, length(s)) = s
    )
    or exists (
      select 1 from jsonb_array_elements_text(p_class -> 'prefixes') s
      where length(p_token) > length(s) and left(p_token, length(s)) = s
    )
$fn$;

-- The ACTIVE chart allergens a medication name matches (findAllergyConflicts):
-- a shared token of 4+ letters (NAME), or the drug is in a class the
-- allergen names or shares a member of (CLASS). Empty array = no conflict.
create or replace function private.medication_allergy_conflicts(
  p_agency_id uuid,
  p_individual_id uuid,
  p_medication_name text
)
returns text[]
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_rules jsonb := private.medication_allergy_rules();
  v_drug text[] := private.medication_allergy_tokens(p_medication_name, v_rules);
  v_allergy jsonb;
  v_allergen text;
  v_atoks text[];
  v_class jsonb;
  v_hit boolean;
  v_out text[] := '{}'::text[];
begin
  if coalesce(cardinality(v_drug), 0) = 0 then
    return v_out;
  end if;
  for v_allergy in
    select a
    from public.individual_profiles p
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(p.profile -> 'allergies') = 'array'
           then p.profile -> 'allergies' else '[]'::jsonb end
    ) as a
    where p.individual_id = p_individual_id
      and p.agency_id = p_agency_id
  loop
    continue when jsonb_typeof(v_allergy) <> 'object';
    continue when jsonb_typeof(v_allergy -> 'allergen') is distinct from 'string';
    continue when (v_allergy ->> 'status') is not distinct from 'resolved';
    v_allergen := btrim(v_allergy ->> 'allergen');
    continue when v_allergen = '';
    v_atoks := private.medication_allergy_tokens(v_allergen, v_rules);
    v_hit := exists (
      select 1 from unnest(v_atoks) a
      where length(a) >= 4 and a = any (v_drug)
    );
    if not v_hit then
      for v_class in select c from jsonb_array_elements(v_rules -> 'classes') c loop
        if exists (select 1 from unnest(v_drug) d where private.medication_allergy_in_class(d, v_class))
           and exists (
             select 1 from unnest(v_atoks) a
             where ((v_class -> 'keywords') ? a) or private.medication_allergy_in_class(a, v_class)
           ) then
          v_hit := true;
          exit;
        end if;
      end loop;
    end if;
    if v_hit and not (v_allergen = any (v_out)) then
      v_out := v_out || v_allergen;
    end if;
  end loop;
  return v_out;
end;
$fn$;

revoke all on function private.medication_allergy_conflicts(uuid, uuid, text) from public, anon;

-- 3. Insert policy: a fresh draft carries no override / discard state --------

drop policy if exists medication_orders_insert on public.medication_orders;
create policy medication_orders_insert on public.medication_orders
for insert to authenticated
with check (
  (select private.can_read_individual(agency_id, individual_id))
  and (select private.role_key_in(agency_id, '{administrator,compliance_admin,program_manager,nurse}'))
  and status = 'draft'
  and created_by = (select auth.uid())
  and medication_id is null
  and activated_by is null
  and activated_at is null
  and discontinued_by is null
  and discontinued_at is null
  and allergy_override_by is null
  and allergy_override_at is null
  and length(btrim(allergy_override_reason)) = 0
  and cardinality(allergy_override_allergens) = 0
  and discarded_by is null
  and discarded_at is null
);

-- 4. Workflow trigger (replaces the 20261027122000 version) -----------------
--
-- Everything the original guard enforced is kept verbatim in intent:
-- ownership is immutable; draft -> active is the only activation, against
-- the signed-in user, with a validated MAR link; active -> discontinued is
-- the only discontinuation; with no status change only draft body fields
-- move. Added for T94: the allergy gate on activation, draft -> discarded,
-- and the override / discard records as lifecycle history.
create or replace function private.medication_orders_workflow_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body_changed boolean;
  v_lifecycle_changed boolean;
  v_override_changed boolean;
  v_discard_changed boolean;
  v_conflicts text[];
begin
  if new.id is distinct from old.id
     or new.agency_id is distinct from old.agency_id
     or new.individual_id is distinct from old.individual_id
     or new.created_by is distinct from old.created_by
     or new.created_by_name is distinct from old.created_by_name
     or new.created_at is distinct from old.created_at then
    raise exception 'Medication order ownership cannot be changed.'
      using errcode = 'check_violation';
  end if;

  v_body_changed := (
    old.medication_name, old.dose, old.route, old.schedule,
    old.schedule_times, old.is_prn, old.start_date, old.end_review_date,
    old.prescriber_name, old.reason
  ) is distinct from (
    new.medication_name, new.dose, new.route, new.schedule,
    new.schedule_times, new.is_prn, new.start_date, new.end_review_date,
    new.prescriber_name, new.reason
  );
  v_override_changed := (
    old.allergy_override_reason, old.allergy_override_by, old.allergy_override_by_name,
    old.allergy_override_at, old.allergy_override_allergens
  ) is distinct from (
    new.allergy_override_reason, new.allergy_override_by, new.allergy_override_by_name,
    new.allergy_override_at, new.allergy_override_allergens
  );
  v_discard_changed := (
    old.discarded_by, old.discarded_by_name, old.discarded_at, old.discard_reason
  ) is distinct from (
    new.discarded_by, new.discarded_by_name, new.discarded_at, new.discard_reason
  );
  v_lifecycle_changed := (
    old.activated_by, old.activated_by_name, old.activated_at,
    old.discontinued_by, old.discontinued_by_name, old.discontinued_at,
    old.discontinue_reason
  ) is distinct from (
    new.activated_by, new.activated_by_name, new.activated_at,
    new.discontinued_by, new.discontinued_by_name, new.discontinued_at,
    new.discontinue_reason
  ) or v_override_changed or v_discard_changed;

  if new.status is distinct from old.status then
    if old.status = 'draft' and new.status = 'active' then
      if new.activated_by is distinct from (select auth.uid())
         or new.activated_at is null then
        raise exception 'An order can only be activated by the signed-in user.'
          using errcode = 'check_violation';
      end if;
      if new.discontinued_by is not null or new.discontinued_at is not null then
        raise exception 'An order cannot be discontinued in the same write that activates it.'
          using errcode = 'check_violation';
      end if;
      if v_discard_changed then
        raise exception 'An order cannot be discarded in the same write that activates it.'
          using errcode = 'check_violation';
      end if;
      if v_body_changed then
        raise exception 'Activating an order cannot change what the prescriber ordered.'
          using errcode = 'check_violation';
      end if;
      -- T94 allergy gate: checked against the chart AS IT IS NOW, so an
      -- allergy recorded after the draft was written still blocks it.
      v_conflicts := private.medication_allergy_conflicts(
        new.agency_id, new.individual_id, new.medication_name
      );
      if cardinality(v_conflicts) > 0 then
        if length(btrim(coalesce(new.allergy_override_reason, ''))) = 0
           or new.allergy_override_by is distinct from (select auth.uid())
           or new.allergy_override_at is null then
          raise exception 'Allergy warning: % matches the active allergy to % on this chart. Activation needs a recorded override reason.',
            new.medication_name, array_to_string(v_conflicts, ', ')
            using errcode = 'check_violation';
        end if;
        if not (v_conflicts <@ new.allergy_override_allergens) then
          raise exception 'The allergy override must name every matched allergy (%).',
            array_to_string(v_conflicts, ', ')
            using errcode = 'check_violation';
        end if;
      elsif v_override_changed
            and new.allergy_override_by is distinct from (select auth.uid()) then
        raise exception 'An allergy override can only be recorded by the signed-in user.'
          using errcode = 'check_violation';
      end if;
      if new.medication_id is null then
        raise exception 'An order can only be activated once it is linked to the MAR medication it feeds.'
          using errcode = 'check_violation';
      end if;
      if not exists (
        select 1
        from public.medications m
        where m.id = new.medication_id
          and m.agency_id = new.agency_id
          and m.individual_id = new.individual_id
          and m.source_order_id = new.id
      ) then
        raise exception 'The MAR medication linked at activation must belong to the same agency and Individual and point back to this order.'
          using errcode = 'check_violation';
      end if;
      if not exists (
        select 1
        from public.med_inventory i
        where i.medication_id = new.medication_id
          and i.agency_id = new.agency_id
          and i.individual_id = new.individual_id
      ) then
        raise exception 'An order can only be activated once its dose schedule has been projected to the MAR.'
          using errcode = 'check_violation';
      end if;
    elsif old.status = 'active' and new.status = 'discontinued' then
      if new.discontinued_by is distinct from (select auth.uid())
         or new.discontinued_at is null
         or length(btrim(new.discontinue_reason)) = 0 then
        raise exception 'An order can only be discontinued by the signed-in user, with a reason.'
          using errcode = 'check_violation';
      end if;
      if (new.activated_by, new.activated_at, new.medication_id)
         is distinct from (old.activated_by, old.activated_at, old.medication_id)
         or v_override_changed or v_discard_changed then
        raise exception 'The activation record of an order cannot be rewritten.'
          using errcode = 'check_violation';
      end if;
      if v_body_changed then
        raise exception 'Discontinuing an order cannot change what the prescriber ordered.'
          using errcode = 'check_violation';
      end if;
    elsif old.status = 'draft' and new.status = 'discarded' then
      if new.discarded_by is distinct from (select auth.uid())
         or new.discarded_at is null then
        raise exception 'A draft order can only be discarded by the signed-in user.'
          using errcode = 'check_violation';
      end if;
      if v_body_changed then
        raise exception 'Discarding an order cannot change what the prescriber ordered.'
          using errcode = 'check_violation';
      end if;
      if new.medication_id is not null
         or (new.activated_by, new.activated_by_name, new.activated_at,
             new.discontinued_by, new.discontinued_by_name, new.discontinued_at,
             new.discontinue_reason)
            is distinct from
            (old.activated_by, old.activated_by_name, old.activated_at,
             old.discontinued_by, old.discontinued_by_name, old.discontinued_at,
             old.discontinue_reason)
         or v_override_changed then
        raise exception 'A discarded draft never links to the MAR and carries no activation record.'
          using errcode = 'check_violation';
      end if;
    else
      raise exception 'Invalid medication order status transition.'
        using errcode = 'check_violation';
    end if;
  else
    if v_lifecycle_changed then
      raise exception 'Activation, discontinuation, override, and discard records cannot be edited directly.'
        using errcode = 'check_violation';
    end if;
    if new.medication_id is distinct from old.medication_id then
      raise exception 'The MAR medication link is only set when an order is activated.'
        using errcode = 'check_violation';
    end if;
    if old.status <> 'draft' and v_body_changed then
      raise exception 'Only a draft medication order can be edited.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

commit;
