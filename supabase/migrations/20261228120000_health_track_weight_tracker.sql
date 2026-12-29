-- X8: Weight gets a tracker of its own on the Individual chart.
--
-- Weight rides public.health_track_entries like every other tracker
-- (migrations 20261027120000_therap_core_gaps_1.sql and
-- 20261027130000_therap_core_gaps_2.sql): one entry shape with the
-- kind-specific fields (weightLb, timeOfDay, method) in the details jsonb,
-- the same health.record permission, and the same RLS policies. Insert,
-- the correction RPC (correct_health_track_entry, 20261027202000), the
-- void RPC (void_health_track_entry, 20261220120000) and the keep-history
-- trigger are all kind-agnostic, so the roles that can record a weight
-- entry can also correct or void it, with every earlier version kept.
--
-- The kind list below is the current full list (unchanged since
-- 20261027130000_therap_core_gaps_2.sql) plus 'weight'.
--
-- The only schema change is widening the kind check so 'weight' can be
-- stored. Seizure "no seizure activity" observations need no schema
-- change: the entry type lives in the details jsonb, as intake's
-- meal/fluid and elimination's bowel/urination/emesis already do.

alter table public.health_track_entries
  drop constraint health_track_entries_kind_check;

alter table public.health_track_entries
  add constraint health_track_entries_kind_check
  check (kind in (
    'immunization', 'lab', 'infection', 'sleep',
    'intake', 'elimination', 'vitals', 'weight', 'seizure',
    'menses', 'skin', 'glucose', 'respiratory'
  ));
