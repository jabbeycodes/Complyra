/**
 * X7 (d): a scheduling change's Activity log entry is written with the
 * change itself, never by a separate call from the screen. Hosted, the
 * hr_shifts_audit and hr_open_shifts_audit triggers write it in the same
 * transaction as the row (20261229100000). In the local demo the HR and
 * open-shift stores write the entry and then the schedule as a recoverable
 * pair (two storage keys, so not one transaction): if either write is
 * refused, the change is not kept, the entry is taken back, and the save
 * reports the error (src/data/localShiftAudit.ts).
 *
 * All a scheduling screen does after a save is reload the workspace, so the
 * Activity log shows the new entry without a page reload. A failed reload
 * changes nothing: the entry is already stored.
 *
 * T831: call it with `void`, never `await`, while the screen's buttons are
 * held. The change is saved by then, and a whole-workspace reload takes
 * seconds: waiting for it left Cancel shift off on a shift just added.
 */
export async function refreshScheduleActivity(refresh?: (() => Promise<void>) | null): Promise<void> {
  if (refresh) await refresh().catch(() => {});
}
