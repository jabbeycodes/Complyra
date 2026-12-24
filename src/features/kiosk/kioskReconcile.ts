/**
 * kioskReconcile.ts — A2: reconcile the kiosk's local punch queue with the
 * server-confirmed record.
 *
 * Two rules, both pure so they are unit-testable:
 *
 * 1. A queued punch is CONFIRMED when the server holds a punch of the same
 *    kind at the same instant for the same person (the queue keeps the
 *    original punchedAt and the server stores it verbatim — T262). A
 *    confirmed record leaves the queue WITHOUT being re-sent, so a punch that
 *    reached the server but was queued anyway (the response was lost, a
 *    read-back failed) is never written twice and never sits "waiting to
 *    sync" forever.
 *
 * 2. The displayed state is the server's state with this person's
 *    still-unconfirmed queued punches laid on top, oldest first. A
 *    server-confirmed clock-in always wins over a stale local "not clocked
 *    in"; a genuinely offline punch still shows until it syncs.
 */

import type { KioskServerPunchState, KioskShiftStatus } from "./kioskClient";
import type { QueuedPunch } from "./kioskQueue";

function instant(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.NaN : ms;
}

/** True when the server already holds this queued punch. */
export function isConfirmedOnServer(
  record: Pick<QueuedPunch, "input">,
  server: Pick<KioskServerPunchState, "punches">,
): boolean {
  const at = instant(record.input.punchedAt);
  if (Number.isNaN(at)) return false;
  return server.punches.some(
    (p) => p.kind === record.input.kind && instant(p.punchedAt) === at,
  );
}

/** Server state as the kiosk's status shape. */
export function statusFromServer(
  server: KioskServerPunchState,
  scheduledShiftLabel: string | null,
): KioskShiftStatus {
  return {
    clockedIn: server.clockedIn,
    sinceIso: server.sinceIso,
    scheduledShiftLabel,
    onBreak: server.onBreak,
    breakSinceIso: server.breakSinceIso,
  };
}

/**
 * Lay this person's unconfirmed queued punches (oldest first) over a base
 * status. Records for other people are ignored.
 */
export function overlayPending(
  base: KioskShiftStatus,
  pending: readonly QueuedPunch[],
  staffId: string,
): KioskShiftStatus {
  const mine = pending
    .filter((r) => r.input.staffId === staffId)
    .sort((a, b) => instant(a.input.punchedAt) - instant(b.input.punchedAt));
  const next: KioskShiftStatus = { ...base };
  for (const record of mine) {
    const { kind, punchedAt } = record.input;
    if (kind === "in") {
      if (!next.clockedIn) next.sinceIso = punchedAt;
      next.clockedIn = true;
    } else if (kind === "out") {
      next.clockedIn = false;
      next.sinceIso = null;
      next.onBreak = false;
      next.breakSinceIso = null;
    } else if (kind === "break_in") {
      next.onBreak = true;
      next.breakSinceIso = punchedAt;
    } else if (kind === "break_out") {
      next.onBreak = false;
      next.breakSinceIso = null;
    }
  }
  return next;
}
