/**
 * obtainedDate.ts — the "Obtained" date rules shared by the desktop binder
 * (BinderPanel) and the phone binder (MobileBinder).
 *
 * BINDER-INTEGRITY item 1: the Obtained input used to live only in
 * component state and reached the server only as part of an upload. A
 * date typed after the file was on file showed on screen (and survived an
 * in-panel reload, which keeps that state) but was never saved, so a fresh
 * binder load showed it empty. A replacement upload also sent the empty
 * state value and wiped the stored date. These helpers make both paths
 * explicit: a date on a file already on file is saved on its own, and an
 * upload without a typed date leaves the stored date alone.
 */
import type { BinderDocument } from "../../data/newHireBinder";

/**
 * What to send as `obtainedOn` with an upload. `undefined` (nothing typed)
 * tells the store to keep whatever date is already on file; a typed value
 * is sent, and a cleared field sends null.
 */
export function obtainedDateForUpload(draft: string | undefined): string | null | undefined {
  if (draft === undefined) return undefined;
  return draft.trim() ? draft.trim() : null;
}

/** The value the Obtained input shows: the unsaved draft, else the date on file. */
export function obtainedDateShown(
  draft: string | undefined,
  doc: Pick<BinderDocument, "obtainedOn"> | null,
): string {
  return draft ?? doc?.obtainedOn ?? "";
}

/**
 * Whether a draft differs from the stored date on a file already on file
 * (so leaving the field should save it). No file yet → the date rides
 * with the upload instead.
 */
export function obtainedDateNeedsSave(
  draft: string | undefined,
  doc: Pick<BinderDocument, "obtainedOn"> | null,
): boolean {
  if (!doc || draft === undefined) return false;
  return (draft.trim() || null) !== (doc.obtainedOn ?? null);
}

/**
 * Who may change the date. A verified file's date is part of the verified
 * record, so only someone who can verify may change it there (the server
 * guard sends any other change back to awaiting verification).
 */
export function canEditObtainedDate(
  doc: Pick<BinderDocument, "status"> | null,
  canUpload: boolean,
  canVerify: boolean,
): boolean {
  if (!canUpload) return false;
  if (doc?.status === "verified") return canVerify;
  return true;
}
