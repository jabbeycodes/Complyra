/**
 * Scheduling entries in the Activity log (X7 d), written with the change.
 *
 * Hosted: the hr_shifts_audit and hr_open_shifts_audit triggers
 * (20261224110000, 20261229100000) write the audit row in the same
 * transaction as the shift row, so a schedule change and its Activity entry
 * land together or not at all. No client call writes these rows.
 *
 * Local demo: there is no database trigger, and the audit log and the
 * schedule are two separate browser storage keys, so the two writes cannot
 * be one transaction. The local HR and open-shift stores make them a
 * recoverable pair instead, in this order:
 *
 *   1. recordLocalShiftAudit() appends the entry to the local api's audit
 *      log (the one the Activity log reads) and stores it. If that fails,
 *      nothing was changed: the save rejects with ShiftAuditWriteError.
 *   2. The store writes the schedule in ONE storage write, and only then
 *      changes its in-memory copy. If that write fails, the schedule in
 *      storage and in memory is still the old one; the store calls
 *      scheduleWriteFailed(), which takes the audit entry back out (a
 *      smaller write than the one that just worked) and rejects with
 *      ShiftScheduleWriteError.
 *   3. If taking the entry back is itself refused, the entry is already gone
 *      from memory, so the next successful save in this tab overwrites it;
 *      the error says the Activity log may show it after a reload until
 *      then. A save never reports success with a mismatched pair.
 *
 * shiftAuditEntries() is the trigger's decision table, line for line.
 */
import type { HrShift } from "./hr";
import type { HrOpenShift } from "./openShifts";
import { shiftWhen } from "./shiftSafeguards";

export type ShiftAuditAction =
  | "shift.created"
  | "shift.updated"
  | "shift.published"
  | "shift.cancelled"
  | "shift.deleted"
  | "shift.corrected"
  | "open_shift.posted";

type ShiftRow = Pick<HrShift, "id" | "agencyId" | "siteId" | "staffId" | "startsAt" | "endsAt" | "status"> &
  Partial<Pick<HrShift, "title">>;

export type ShiftAuditChange =
  | { op: "insert"; after: ShiftRow; correctionReason?: string | null }
  | { op: "update"; before: ShiftRow; after: ShiftRow; correctionReason?: string | null }
  | { op: "delete"; before: ShiftRow }
  | {
      op: "post_open_shift";
      posting: Pick<HrOpenShift, "id" | "agencyId" | "siteId" | "kind" | "audience" | "title" | "startsAt" | "endsAt" | "slots" | "pickupMode">;
    };

export interface ShiftAuditEntry {
  agencyId: string;
  action: ShiftAuditAction;
  targetType: "hr_shift" | "hr_open_shift";
  targetId: string;
  detail: string;
  metadata: Record<string, unknown>;
}

export interface ShiftAuditNames {
  siteName(siteId: string | null): string | null;
  staffName(staffId: string): string | null;
}

/** private.shift_site_label */
function siteLabel(names: ShiftAuditNames, siteId: string | null): string {
  const name = siteId ? names.siteName(siteId) : null;
  return name ? ` at ${name}` : "";
}

/** private.shift_staff_label */
function staffLabel(names: ShiftAuditNames, staffId: string | null): string {
  if (!staffId) return " (open shift)";
  const name = names.staffName(staffId);
  return name ? ` for ${name}` : "";
}

function facts(row: ShiftRow) {
  return { staff_id: row.staffId, site_id: row.siteId, status: row.status, starts_at: row.startsAt, ends_at: row.endsAt };
}

/** The audit rows private.hr_shift_audit / hr_open_shift_audit write for one change. */
export function shiftAuditEntries(change: ShiftAuditChange, names: ShiftAuditNames): ShiftAuditEntry[] {
  if (change.op === "post_open_shift") {
    const p = change.posting;
    const when = p.kind === "temporary" && p.startsAt && p.endsAt ? shiftWhen(p.startsAt, p.endsAt) : `${p.title} (recurring)`;
    return [
      {
        agencyId: p.agencyId,
        action: "open_shift.posted",
        targetType: "hr_open_shift",
        targetId: p.id,
        detail: `Open shift posted: ${when}${siteLabel(names, p.siteId)}`,
        metadata: {
          site_id: p.siteId, kind: p.kind, audience: p.audience, slots: p.slots,
          pickup_mode: p.pickupMode, starts_at: p.startsAt, ends_at: p.endsAt,
        },
      },
    ];
  }
  if (change.op === "delete") {
    const old = change.before;
    return [
      {
        agencyId: old.agencyId,
        action: "shift.deleted",
        targetType: "hr_shift",
        targetId: old.id,
        detail: `Shift deleted: ${shiftWhen(old.startsAt, old.endsAt)}${siteLabel(names, old.siteId)}`,
        metadata: { ...facts(old), title: old.title ?? null },
      },
    ];
  }
  const row = change.after;
  const when = shiftWhen(row.startsAt, row.endsAt);
  const where = siteLabel(names, row.siteId);
  const entry = (action: ShiftAuditAction, detail: string, metadata: Record<string, unknown>): ShiftAuditEntry => ({
    agencyId: row.agencyId,
    action,
    targetType: "hr_shift",
    targetId: row.id,
    detail,
    metadata,
  });
  const entries: ShiftAuditEntry[] = [];
  const old = change.op === "update" ? change.before : null;
  if (old && row.status === "cancelled" && old.status !== "cancelled") {
    entries.push(
      entry("shift.cancelled", `Shift cancelled: ${when}${where}`, {
        staff_id: old.staffId, site_id: row.siteId, previous_status: old.status, starts_at: row.startsAt, ends_at: row.endsAt,
      }),
    );
  }
  const reason = change.correctionReason?.trim();
  if (reason) {
    entries.push(
      entry("shift.corrected", `Past shift corrected: ${when}${where}. Reason: ${reason}`, {
        reason,
        before: old ? facts(old) : null,
        after: facts(row),
      }),
    );
  }
  if (entries.length) return entries;
  if (!old) {
    return [
      entry(
        "shift.created",
        `Shift added: ${when}${where}${staffLabel(names, row.staffId)}${row.status === "scheduled" ? " (draft)" : ""}`,
        facts(row),
      ),
    ];
  }
  if (old.status === "scheduled" && row.status === "published") {
    return [
      entry("shift.published", `Shift published: ${when}${where}${staffLabel(names, row.staffId)}`, {
        ...facts(row),
        previous_status: old.status,
      }),
    ];
  }
  const changed =
    (row.staffId ?? null) !== (old.staffId ?? null) ||
    row.startsAt !== old.startsAt ||
    row.endsAt !== old.endsAt ||
    (row.siteId ?? null) !== (old.siteId ?? null) ||
    row.status !== old.status;
  if (!changed) return [];
  return [
    entry("shift.updated", `Shift changed: ${when}${where}${staffLabel(names, row.staffId)}`, {
      ...facts(row),
      before: facts(old),
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* Local demo: the audit log the local stores write into               */
/* ------------------------------------------------------------------ */

/** A local audit log (the local api's store) that can take scheduling entries. */
export interface LocalShiftAuditLog {
  /** The agency's data lives in this log's store. */
  holdsAgency(agencyId: string): boolean;
  /** Someone in this agency is signed in on this store. */
  signedInTo(agencyId: string): boolean;
  /**
   * Appends the entries of one save and persists them in one write, or
   * throws having kept none of them. Called before the caller keeps its
   * shift change. Returns how to take them back out (removes them and
   * persists again; throws if that write is refused).
   */
  append(changes: ShiftAuditChange[], fallbackActorId: string): () => void;
}

const logs: LocalShiftAuditLog[] = [];

/** The local api registers its store here (most recent first). */
export function registerLocalShiftAuditLog(log: LocalShiftAuditLog): void {
  const at = logs.indexOf(log);
  if (at >= 0) logs.splice(at, 1);
  logs.unshift(log);
}

export function unregisterLocalShiftAuditLog(log: LocalShiftAuditLog): void {
  const at = logs.indexOf(log);
  if (at >= 0) logs.splice(at, 1);
}

function agencyOf(change: ShiftAuditChange): string {
  if (change.op === "post_open_shift") return change.posting.agencyId;
  return change.op === "delete" ? change.before.agencyId : change.after.agencyId;
}

export class ShiftAuditWriteError extends Error {
  constructor(cause: unknown) {
    super("Not saved: the Activity log entry for this change could not be written, so the schedule was left as it was. Try again.");
    this.name = "ShiftAuditWriteError";
    (this as { cause?: unknown }).cause = cause;
  }
}

export class ShiftScheduleWriteError extends Error {
  /** The audit entry could not be taken back out of storage. */
  readonly auditLeftBehind: boolean;
  constructor(cause: unknown, auditLeftBehind: boolean) {
    super(
      auditLeftBehind
        ? "Not saved: the schedule could not be stored in this browser, so the change was not made. Its Activity log entry could not be taken back yet: if this page is reloaded before the next save, the Activity log may still show it. Try again."
        : "Not saved: the schedule could not be stored in this browser, so the change was not made and nothing was added to the Activity log. Try again.",
    );
    this.name = "ShiftScheduleWriteError";
    this.auditLeftBehind = auditLeftBehind;
    (this as { cause?: unknown }).cause = cause;
  }
}

/** Takes nothing back: no local audit log took an entry. */
const NOTHING_TO_UNDO = () => {};

/**
 * Step 1: writes the change's entries into the local audit log that holds
 * its agency, preferring one with someone of that agency signed in (the
 * actor, like auth.uid() in the trigger). Throws ShiftAuditWriteError when
 * the write fails; the caller must then not keep its change. Returns how to
 * take the entries back if the schedule write then fails. Without any local
 * audit log for the agency (a bare store in a unit test) nothing is written.
 */
export function recordLocalShiftAudit(change: ShiftAuditChange | ShiftAuditChange[], actorId: string): () => void {
  const changes = Array.isArray(change) ? change : [change];
  if (!changes.length) return NOTHING_TO_UNDO;
  const agencyId = agencyOf(changes[0]);
  const log = logs.find((row) => row.signedInTo(agencyId)) ?? logs.find((row) => row.holdsAgency(agencyId));
  if (!log) return NOTHING_TO_UNDO;
  try {
    return log.append(changes, actorId);
  } catch (err) {
    throw err instanceof ShiftAuditWriteError ? err : new ShiftAuditWriteError(err);
  }
}

/**
 * Step 2 failed: the schedule write was refused after the audit entry was
 * stored. Takes the entry back and returns the error the save rejects with.
 */
export function scheduleWriteFailed(undoAudit: () => void, cause: unknown): ShiftScheduleWriteError {
  try {
    undoAudit();
    return new ShiftScheduleWriteError(cause, false);
  } catch {
    return new ShiftScheduleWriteError(cause, true);
  }
}

/**
 * Runs both steps for one scheduling save: the audit entry, then the
 * schedule write (which must throw when storage refuses it, and must not
 * change any in-memory copy until it has succeeded). A save that moves more
 * than one shift (an approved swap) passes every change; all are for one agency.
 */
export function saveWithLocalShiftAudit(change: ShiftAuditChange | ShiftAuditChange[], actorId: string, writeSchedule: () => void): void {
  const undoAudit = recordLocalShiftAudit(change, actorId);
  try {
    writeSchedule();
  } catch (err) {
    throw scheduleWriteFailed(undoAudit, err);
  }
}
