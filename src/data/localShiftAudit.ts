/**
 * Scheduling entries in the Activity log (X7 d), written with the change.
 *
 * Hosted: the hr_shifts_audit and hr_open_shifts_audit triggers
 * (20261224110000, 20261229100000) write the audit row in the same
 * transaction as the shift row, so a schedule change and its Activity entry
 * land together or not at all. No client call writes these rows.
 *
 * Local demo: there is no database trigger, so the local HR store and the
 * local open-shift store call recordLocalShiftAudit() inside the same
 * synchronous mutation, before they persist the change. The entry goes into
 * the local api's own audit log (the one the Activity log reads). If that
 * write throws, the store throws too and the shift change is not kept.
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
   * Appends the entries and persists them, or throws having kept none of
   * them. Called before the caller keeps its shift change.
   */
  append(change: ShiftAuditChange, fallbackActorId: string): void;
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

/**
 * Writes the change's entries into the local audit log that holds its
 * agency, preferring one with someone of that agency signed in (the actor,
 * like auth.uid() in the trigger). Throws ShiftAuditWriteError when the
 * write fails; the caller must then not keep its change. Without any local
 * audit log for the agency (a bare store in a unit test) nothing is written.
 */
export function recordLocalShiftAudit(change: ShiftAuditChange, actorId: string): void {
  const agencyId = agencyOf(change);
  const log = logs.find((row) => row.signedInTo(agencyId)) ?? logs.find((row) => row.holdsAgency(agencyId));
  if (!log) return;
  try {
    log.append(change, actorId);
  } catch (err) {
    throw err instanceof ShiftAuditWriteError ? err : new ShiftAuditWriteError(err);
  }
}
