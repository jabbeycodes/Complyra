/**
 * X7 (d): a scheduling change's Activity log entry is written with the
 * change itself, never by a separate call from the screen. Hosted, the
 * hr_shifts_audit and hr_open_shifts_audit triggers write it in the same
 * transaction as the row (20261229100000); in the local demo the HR and
 * open-shift stores write it inside the same save (src/data/localShiftAudit.ts).
 * A change whose entry cannot be written is not saved, and the save reports
 * the error.
 *
 * All a scheduling screen does after a save is reload the workspace, so the
 * Activity log shows the new entry without a page reload. A failed reload
 * changes nothing: the entry is already stored.
 */
export async function refreshScheduleActivity(refresh?: (() => Promise<void>) | null): Promise<void> {
  if (refresh) await refresh().catch(() => {});
}
