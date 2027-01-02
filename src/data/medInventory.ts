/**
 * Med inventory countdown — deterministic projection of medication supply.
 *
 * No cron, no background job: the current count is derived from the
 * delivery-day quantity, the dosing schedule, elapsed calendar days, and PRN
 * doses logged since delivery. Same inputs always give the same output, so
 * every render recomputes it on the fly.
 */
import { daysBetween, todayIso, type Medication, type MedicationDelivery } from "./chart";
import {
  baselineMomentMs,
  centralWallTimeMs,
  formatPillCount,
  medCountdown,
  newestCountRecord,
  type MedCountdown,
} from "../features/mobile/medcount";
import { formatCentralTime, formatIsoDay } from "../features/mobile/mar";
import { pairMarksWithExceptions } from "./marMonth";
import type { MedDoseMark } from "./types";
import {
  DEFAULT_MED_LOW_THRESHOLD_DAYS,
  type AddMedDoseExceptionInput,
  type DoseExceptionKind,
  type MedCountUnknown,
  type MedDeliverySummary,
  type MedDoseException,
  type MedInventoryRecord,
  type MedInventoryStatus,
  type MedInventoryView,
  type MedSupplyStatus,
} from "./types";

export { DEFAULT_MED_LOW_THRESHOLD_DAYS };
export type { MedInventoryStatus };

export interface ProjectInventoryInput {
  /** Pill count on the day of delivery (the counted bottle). */
  deliveryQty: number;
  /** Scheduled pills per day; 0 for PRN meds. */
  dosesPerDay: number;
  /** ISO date of the delivery-day count. */
  deliveredOn: string | null;
  /** ISO date to project to; defaults to today. */
  today?: string;
  /** PRN doses given since delivery. Dated outside [deliveredOn, today] are ignored. */
  dosesLogged?: Array<{ date: string; pills: number }>;
  /** Wasted-pill exceptions in the window: their pills are subtracted (T615: callers pass Wasted only). */
  doseExceptions?: Array<{ date: string; pills: number }>;
  /** Days of doses remaining that trigger a reorder alert. */
  lowThresholdDays?: number;
  /** ISO date the reorder alert was last acknowledged, if any. */
  reorderAcknowledgedOn?: string | null;
}

export interface InventoryProjection {
  currentCount: number;
  daysRemaining: number | null;
  reorderPointPills: number;
  status: MedInventoryStatus;
  alertActive: boolean;
}

/**
 * projectInventory(deliveryQty, dosesPerDay, deliveryDate, today, dosesLogged)
 * -> { currentCount, daysRemaining, status }.
 *
 * Scheduled meds drop by dosesPerDay for each full calendar day since the
 * delivery-day count. PRN meds never auto-drop; only logged PRN doses
 * decrement them. Wasted pills subtract for any med kind; refused and held
 * doses never leave the bottle (T615), so they are not passed in. Status: "out" at zero pills, "critical" at <= 2 days (or
 * <= 2 pills for PRN), "low" at or under the reorder threshold, else "ok".
 */
export function projectInventory(input: ProjectInventoryInput): InventoryProjection {
  const {
    deliveryQty,
    dosesPerDay,
    today = todayIso(),
    dosesLogged = [],
    doseExceptions = [],
    lowThresholdDays = DEFAULT_MED_LOW_THRESHOLD_DAYS,
    reorderAcknowledgedOn = null,
  } = input;
  const deliveredOn = (input.deliveredOn ?? today).slice(0, 10);
  const elapsed = Math.max(0, daysBetween(deliveredOn, today));
  const scheduledUsed = dosesPerDay > 0 ? elapsed * dosesPerDay : 0;
  // Dose logs only apply to PRN meds: scheduled consumption is purely
  // time-based (logPrnDose only ever targets PRN medications).
  let prnUsed = 0;
  if (dosesPerDay === 0) {
    for (const dose of dosesLogged) {
      const on = dose.date.slice(0, 10);
      if (on >= deliveredOn && on <= today && dose.pills > 0) prnUsed += dose.pills;
    }
  }
  // Wasted pills subtract for scheduled AND PRN meds — a wasted dose is
  // gone regardless of schedule. Out-of-window exceptions (before delivery
  // or after today) are ignored.
  let exceptionUsed = 0;
  for (const exception of doseExceptions) {
    const on = exception.date.slice(0, 10);
    if (on >= deliveredOn && on <= today && exception.pills > 0) {
      exceptionUsed += exception.pills;
    }
  }
  const currentCount = Math.max(
    0,
    Math.round((deliveryQty - scheduledUsed - prnUsed - exceptionUsed) * 100) / 100,
  );
  const daysRemaining = dosesPerDay > 0 ? Math.floor(currentCount / dosesPerDay) : null;
  const threshold = Math.max(1, Math.floor(lowThresholdDays));
  const reorderPointPills = dosesPerDay > 0 ? Math.ceil(threshold * dosesPerDay) : threshold;

  let status: MedInventoryStatus;
  if (currentCount <= 0) {
    status = "out";
  } else if (daysRemaining !== null) {
    status = daysRemaining <= 2 ? "critical" : daysRemaining <= threshold ? "low" : "ok";
  } else {
    status = currentCount <= 2 ? "critical" : currentCount <= threshold ? "low" : "ok";
  }
  const alertActive =
    status !== "ok" && (reorderAcknowledgedOn == null || reorderAcknowledgedOn < today);
  return { currentCount, daysRemaining, reorderPointPills, status, alertActive };
}

/**
 * Total order over delivery/count rows, newest first: count date, then
 * the moment the count was recorded (timestamped rows before legacy
 * rows that carry none), then row id. The countdown's baseline pick
 * (medCountdown) and the server's expected-count RPC order rows this
 * way; the projection must agree. Two counts recorded on the same day
 * otherwise leave the anchor — and with it the forecast figure, the
 * status, and the days-left — to the caller's row order, which the
 * hosted backend does not guarantee between loads, so the same med's
 * forecast could flip between two values with no count event in
 * between (sim batches 82–86).
 */
export function compareDeliveryRecency(
  a: MedicationDelivery,
  b: MedicationDelivery,
): number {
  const byDay = b.countedOn.localeCompare(a.countedOn);
  if (byDay !== 0) return byDay;
  const aAt = a.countedAt ?? "";
  const bAt = b.countedAt ?? "";
  if (aAt !== bAt) return bAt.localeCompare(aAt);
  return b.id.localeCompare(a.id);
}

/**
 * T615: does this dose exception take pills out of the supply? Only Wasted
 * does — a refused or held dose was never taken, so its pill remains on
 * hand. One rule for the forecast, the countdown and the server's
 * expected-count RPC (record_medication_delivery).
 */
export function exceptionDeductsPills(kind: DoseExceptionKind): boolean {
  return kind === "wasted";
}

export interface ProjectMedInventoryInput {
  med: Medication;
  /** Stored Phase-6 row, if one exists for this medication. */
  inventory: MedInventoryRecord | null;
  /** Delivery/count records, any order; the newest anchors the projection. */
  deliveries: MedicationDelivery[];
  /** PRN doses logged since delivery (hosted backend reads prn_dose_logs). */
  prnDoses: Array<{ date: string; pills: number }>;
  /** Refused / held / wasted dose exceptions. Only Wasted pills are subtracted
   * from the forecast (T615); all kinds stay on the view's history list. */
  doseExceptions: MedDoseException[];
  /** medicationAllergyAlert() for this medication and the chart's allergies. */
  allergyAlert?: MedInventoryView["allergyAlert"];
  today?: string;
}

/**
 * Build the full inventory view for one medication. The projection anchors on
 * the newest delivery record (falling back to the medication row for meds
 * counted before any delivery record exists). PRN meds: when no per-dose log
 * is available (local backend), the medication row's remainingPills — which
 * logPrnDose decrements directly — is the exact count, so the lower of the
 * two anchors wins instead of double-counting.
 */
export function projectMedInventory(input: ProjectMedInventoryInput): MedInventoryView {
  const today = input.today ?? todayIso();
  const { med } = input;
  const latest = [...input.deliveries].sort(compareDeliveryRecency)[0];
  const anchorQty = latest ? latest.remainingPills : med.remainingPills;
  const anchorDate = latest ? latest.countedOn || today : med.lastDeliveryOn || today;
  const anchorPerDay = latest ? latest.pillsPerDay : med.pillsPerDay;
  const dosesPerDay = med.kind === "prn" ? 0 : anchorPerDay;

  let deliveryQty = anchorQty;
  let dosesLogged = med.kind === "prn" ? input.prnDoses : [];
  if (med.kind === "prn" && dosesLogged.length === 0 && med.remainingPills < anchorQty) {
    deliveryQty = med.remainingPills;
  }
  const inWindow = dosesLogged.filter((dose) => {
    const on = dose.date.slice(0, 10);
    return on >= anchorDate.slice(0, 10) && on <= today;
  });
  // T615: only Given doses (time-based for scheduled meds), PRN doses and
  // Wasted pills deduct. A refused or held dose's pill stays in the bottle.
  const inWindowExceptions = input.doseExceptions
    .filter((exception) => {
      if (!exceptionDeductsPills(exception.kind)) return false;
      const on = exception.occurredOn.slice(0, 10);
      return on >= anchorDate.slice(0, 10) && on <= today;
    })
    .map((exception) => ({ date: exception.occurredOn.slice(0, 10), pills: exception.pillsAffected }));

  const projection = projectInventory({
    deliveryQty,
    dosesPerDay,
    deliveredOn: anchorDate,
    today,
    dosesLogged: inWindow,
    doseExceptions: inWindowExceptions,
    lowThresholdDays: input.inventory?.lowThresholdDays ?? DEFAULT_MED_LOW_THRESHOLD_DAYS,
    reorderAcknowledgedOn: input.inventory?.reorderAcknowledgedOn ?? null,
  });

  const countUnknown: MedCountUnknown | null = med.countUnknownAt
    ? {
        markedAt: med.countUnknownAt,
        markedByName: med.countUnknownByName ?? null,
        reason: med.countUnknownReason ?? "",
      }
    : null;
  const lastCountedOn = latest
    ? latest.countedOn.slice(0, 10)
    : (med.lastDeliveryOn ?? null);

  return {
    id: input.inventory?.id ?? `pending-${med.id}`,
    agencyId: med.agencyId,
    individualId: med.individualId,
    medicationId: med.id,
    medicationName: med.name,
    prescriptionFileId: med.prescriptionFileId ?? null,
    route: med.route ?? null,
    directions: med.directions ?? null,
    strength: med.strength,
    kind: med.kind,
    dosesPerDay,
    doseTimes: input.inventory?.doseTimes ?? [],
    firstDoseDate: input.inventory?.firstDoseDate ?? null,
    firstDoseTime: input.inventory?.firstDoseTime ?? null,
    quantityOnDelivery: deliveryQty,
    deliveredOn: anchorDate.slice(0, 10),
    // The countdown baseline's date: the newest delivery/count row wins;
    // meds counted before delivery rows existed fall back to the
    // medication row's last-delivery date. Null = never counted.
    lastCountedOn,
    countUnknown,
    allergyAlert: input.allergyAlert ?? null,
    lowThresholdDays:
      input.inventory?.lowThresholdDays ?? DEFAULT_MED_LOW_THRESHOLD_DAYS,
    reorderAcknowledgedOn: input.inventory?.reorderAcknowledgedOn ?? null,
    updatedAt: input.inventory?.updatedAt ?? null,
    ...projection,
    // With no count to rely on, the projection's band is made up (a
    // never-counted med projects to zero). Say so here, at the source, so no
    // reader of `status` can call it stocked or out.
    ...(countUnknown || lastCountedOn === null
      ? { status: "unknown" as const, daysRemaining: null, alertActive: false }
      : {}),
    prnDosesSinceDelivery: inWindow.length,
    deliveries: [...input.deliveries]
      .sort(compareDeliveryRecency)
      .slice(0, 8)
      .map((row) => ({
        id: row.id,
        countedOn: row.countedOn,
        countedAt: row.countedAt ?? null,
        remainingPills: row.remainingPills,
        pillsPerDay: row.pillsPerDay,
        recordedBy: row.recordedBy,
        recordedByName: row.recordedByName ?? null,
        expectedPills: row.expectedPills ?? null,
        varianceReason: row.varianceReason ?? null,
      })),
    doseExceptions: [...input.doseExceptions].sort((a, b) =>
      a.occurredOn < b.occurredOn ? 1 : -1,
    ),
  };
}

/**
 * The figure a fresh count is expected to match: the countdown's
 * baseline-and-burn-down number for this med (newest count baseline minus
 * recorded administrations since it). Null when the med has never been
 * counted — a first count has no expectation to disagree with. A count marked
 * unknown keeps its last figure here: marking it unknown must not be a way to
 * skip explaining missing pills (the server's count RPC checks the same).
 */
export function expectedCountNow(
  view: MedInventoryView,
  marks: MedDoseMark[],
  today: string,
): number | null {
  const countdown = medCountdown(view, marks, today);
  return countdown.hasBaseline ? countdown.pillsLeft : null;
}

/**
 * Why a count may not be recorded as-is, or null when it may. A count that
 * differs from the expected on-hand figure needs a note explaining the
 * variance; a matching count (the happy path) needs nothing extra.
 */
export function countVarianceProblem(
  expected: number | null,
  entered: number,
  varianceReason?: string | null,
): string | null {
  if (expected === null) return null;
  if (Math.round(entered * 100) === Math.round(expected * 100)) return null;
  if (varianceReason && varianceReason.trim()) return null;
  return `The count differs from the expected ${expected} pills on hand. Add a note explaining the variance.`;
}

const SEVERITY: Record<MedInventoryStatus, number> = {
  out: 0,
  critical: 1,
  unknown: 2,
  low: 3,
  ok: 4,
};

/** Worst status first, then fewest days remaining. */
export function compareMedInventory(a: MedInventoryView, b: MedInventoryView) {
  const byStatus = SEVERITY[a.status] - SEVERITY[b.status];
  if (byStatus !== 0) return byStatus;
  return (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0);
}

/**
 * Aggregate one home's medication supply for the HM weekly checklist
 * ("Adequate supply of medications in the home").
 *
 * When the caller supplies on-hand figures (`onHandByMed`, keyed by
 * medicationId), the tally classifies by the countdown — the same
 * figure the chart board headlines — never by the view's time-based
 * projection status (PR #261 re-review: the site "Reorder needed"
 * panel fired from the projected count while the chart's countdown
 * said otherwise). Alert rows then carry the countdown's status,
 * pills, and days left, so the badge, the tally, and the chart cannot
 * disagree. A med whose on-hand state is loading or unavailable makes
 * no claim in either direction: it is excluded from every bucket and
 * from the alerts, the home does not read all-clear, and the summary
 * says its count is unavailable. Without the map, classification falls
 * back to the views' own status (unit fixtures and legacy callers).
 */
export function summarizeMedSupply(
  siteId: string,
  siteName: string,
  views: MedInventoryView[],
  today = todayIso(),
  onHandByMed?: ReadonlyMap<string, MedOnHand>,
): MedSupplyStatus {
  // A medication with no count on file (lastCountedOn === null) has no
  // supply state at all: its projection is a fabricated zero, so it must
  // never be counted as "out", never appear as a reorder alert, and never
  // make the home read as stocked or as needing a reorder. It is surfaced
  // as "No count recorded yet" on the per-med surfaces instead.
  const counted: MedInventoryView[] = [];
  const needsCount: MedInventoryView[] = [];
  let uncounted = 0;
  let unknown = 0;
  for (const view of views) {
    if (view.countUnknown) {
      needsCount.push(view);
      continue;
    }
    if (!medHasCountOnFile(view)) {
      uncounted += 1;
      needsCount.push(view);
      continue;
    }
    if (!onHandByMed) {
      if (view.status === "unknown") needsCount.push(view);
      else counted.push(view);
      continue;
    }
    const onHand = onHandByMed.get(view.medicationId);
    if (!onHand || onHand.kind === "never-counted") {
      uncounted += 1;
      needsCount.push(view);
      continue;
    }
    if (onHand.kind !== "counted") {
      unknown += 1;
      continue;
    }
    const status = medOnHandStatus(view, onHand) ?? view.status;
    if (status === "unknown") {
      needsCount.push({ ...view, status, daysRemaining: null, alertActive: false });
      continue;
    }
    counted.push({
      ...view,
      status,
      currentCount: onHand.pillsLeft,
      daysRemaining: onHand.daysLeft,
      alertActive:
        status !== "ok" &&
        (view.reorderAcknowledgedOn == null || view.reorderAcknowledgedOn < today),
    });
  }
  const counts = { ok: 0, low: 0, critical: 0, out: 0 };
  for (const view of counted) {
    if (view.status === "low") counts.low += 1;
    else if (view.status === "critical") counts.critical += 1;
    else if (view.status === "out") counts.out += 1;
    else counts.ok += 1;
  }
  const alerts = counted
    .filter((view) => view.status !== "ok")
    .sort(compareMedInventory);
  // A home is all clear only when every medication has a count to rely on.
  const allClear = alerts.length === 0 && unknown === 0 && needsCount.length === 0;
  const unknownNote =
    unknown > 0
      ? ` On-hand counts are unavailable for ${unknown} medication${unknown === 1 ? "" : "s"} — check the chart.`
      : "";
  // T554: the summary never counts zero of anything ("all 0 medications
  // stocked" read as if the home had been checked and found fine). Each
  // sentence names only what is true and non-empty.
  const meds = (n: number) => `${n} medication${n === 1 ? "" : "s"}`;
  const uncountedNote =
    uncounted > 0 ? ` ${meds(uncounted)} not counted yet.` : "";
  const outdated = needsCount.length - uncounted;
  const recountNote =
    outdated > 0
      ? ` ${meds(outdated)} ${outdated === 1 ? "needs" : "need"} a new count (unknown or out of date).`
      : "";
  const summary = (
    views.length === 0
      ? `${siteName}: no medications on file for this home.`
      : alerts.length > 0
        ? `${siteName}: ${alerts.length} of ${meds(counted.length)} need${alerts.length === 1 ? "s" : ""} reorder` +
          ` (${counts.out} out, ${counts.critical} critical, ${counts.low} low).` +
          uncountedNote
        : counted.length === 0
          ? uncounted > 0 && outdated === 0
            ? `${siteName}: no medication counts recorded yet (${meds(uncounted)} not counted).`
            : `${siteName}:${uncountedNote}` // the notes below say the rest
          : `${siteName}: ${counted.length === 1 ? "the 1 counted medication is" : `all ${counted.length} counted medications are`} stocked.` +
            uncountedNote
  ) + recountNote + unknownNote;
  return {
    siteId,
    siteName,
    checkedOn: today,
    totalMeds: views.length,
    okCount: counts.ok,
    lowCount: counts.low,
    criticalCount: counts.critical,
    outCount: counts.out,
    allClear,
    needsCount,
    alerts,
    summary,
  };
}

/**
 * THE one computed source for a medication's count state, shared by every
 * surface that talks about supply (chart board, forecast card, supply
 * tallies, Audit Me). A med "has a count on file" exactly when its
 * inventory view carries a count date — from a delivery/count record or
 * the row's maintained count date. Anything else (the stored row's raw
 * pill figure, its low flag) is NOT a count state: surfaces that render
 * those as supply truth disagree with the forecast in steady state
 * (batch 33: a never-counted med persistently showed "0 pills left" on
 * the chart board while the forecast said "No count recorded yet").
 */
export function medHasCountOnFile(view: MedInventoryView): boolean {
  // projectMedInventory always sets lastCountedOn (null = never counted);
  // only hand-built fixtures omit the field, and for those the previous
  // counted behavior is preserved.
  return view.lastCountedOn !== null;
}

export type MedSupplyDisplayState =
  /** Inventory views have not arrived yet — no supply claim may render. */
  | { kind: "loading" }
  /** Inventory views failed to load — still no supply claim may render. */
  | { kind: "unavailable" }
  /** Loaded, and the med has no count on file (or no inventory view). */
  | { kind: "never-counted" }
  /** Loaded, and staff marked the count unknown. */
  | { kind: "unknown" }
  /** Loaded, counted, with the projection's supply status. */
  | { kind: "counted"; status: MedInventoryView["status"] };

export function medSupplyDisplayState(
  view: MedInventoryView | null | undefined,
  loadState: "loading" | "ready" | "failed",
): MedSupplyDisplayState {
  if (loadState === "loading") return { kind: "loading" };
  if (loadState === "failed") return { kind: "unavailable" };
  if (view?.countUnknown) return { kind: "unknown" };
  if (!view || !medHasCountOnFile(view)) return { kind: "never-counted" };
  return { kind: "counted", status: view.status };
}

/**
 * The last manual count on file for a med: the newest delivery/count
 * record (view.deliveries is already newest-first by
 * compareDeliveryRecency). Null when no count record exists — a med
 * carried on its maintained row count, or never counted, has no
 * manual count to show, and none is invented.
 *
 * Display only: this is NOT the on-hand figure. Every med surface
 * headlines the computed on-hand count (the countdown — newest count
 * baseline minus doses recorded Given since); this record is shown
 * beneath it, always labeled "Recorded count:", so a reader never has
 * to guess which figure a bare number is (sim retest batches 286/289/291).
 */
export function lastRecordedCount(
  view: Pick<MedInventoryView, "deliveries">,
): { pills: number; countedOn: string } | null {
  const latest = view.deliveries?.[0];
  if (!latest) return null;
  return { pills: latest.remainingPills, countedOn: latest.countedOn.slice(0, 10) };
}

/** "Recorded count: 30 pills · counted Mon, Nov 2" — the label is never dropped. */
export function recordedCountLabel(record: { pills: number; countedOn: string }): string {
  const pills = formatPillCount(record.pills);
  return `Recorded count: ${pills} ${record.pills === 1 ? "pill" : "pills"} · counted ${formatIsoDay(record.countedOn)}`;
}

/** "On hand: 23 pills" — the computed headline figure, always labeled. */
export function onHandLabel(pillsLeft: number): string {
  const pills = formatPillCount(pillsLeft);
  return `On hand: ${pills} ${pillsLeft === 1 ? "pill" : "pills"}`;
}

/**
 * THE on-hand figure for one med, as every surface must render it (chart
 * Medication board headline + days left, supply forecast headline, the
 * "Pills remaining" count-entry prefill, the chart and mobile MAR). It is
 * the countdown — newest count baseline minus doses recorded Given since
 * (medCountdown) — and nothing else. Wave 4C (sim retest batch 311): the
 * forecast card showed the time-based projection (projectInventory's
 * currentCount) as a second "remaining" figure, and the count-entry box
 * was seeded from the stored medication row before the countdown loaded,
 * so one card carried two or three different numbers.
 *
 * `marks` are the med's dose marks from its baseline through today; null
 * while they load or when they failed. Scheduled meds cannot be counted
 * down without them, so the state is "loading" / "unavailable" — the raw
 * recorded count and the projection are never substituted. PRN meds net
 * their dose logs into the view already and do not need marks.
 */
export type MedOnHand =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "never-counted" }
  /** Marked unknown. `lastKnown` is only for checking the next count. */
  | { kind: "unknown"; lastKnown: number | null }
  | {
      kind: "counted";
      pillsLeft: number;
      /** Whole days at the scheduled rate (floored); null for PRN. */
      daysLeft: number | null;
      outOfStock: boolean;
      /**
       * Doses since the count that nobody charted could have used every pill
       * on hand. The figure is then only the most there can be: it cannot
       * back a stocked claim, days left or a run-out date.
       */
      stale?: boolean;
    };

export function medOnHand(
  view: MedInventoryView | null | undefined,
  marks: MedDoseMark[] | null,
  today: string,
  marksLoad: "loading" | "ready" | "failed" = marks ? "ready" : "loading",
): MedOnHand {
  if (view?.countUnknown) {
    const ready = view.kind === "prn" || (marks !== null && marksLoad === "ready");
    return {
      kind: "unknown",
      lastKnown: ready ? expectedCountNow(view, marks ?? [], today) : null,
    };
  }
  if (!view || !medHasCountOnFile(view)) return { kind: "never-counted" };
  if (view.kind === "scheduled" && (!marks || marksLoad !== "ready")) {
    return { kind: marksLoad === "failed" ? "unavailable" : "loading" };
  }
  const countdown = medCountdown(view, marks ?? [], today);
  if (!countdown.hasBaseline || countdown.pillsLeft === null) {
    return { kind: "never-counted" };
  }
  const pillsPerDose = view.dosesPerDay / Math.max(1, view.doseTimes.length);
  const uncharted = unchartedDosesSinceCount(view, marks, today) * pillsPerDose;
  return {
    kind: "counted",
    pillsLeft: countdown.pillsLeft,
    daysLeft: countdown.daysLeft,
    outOfStock: countdown.outOfStock,
    ...(uncharted > 0 && uncharted >= countdown.pillsLeft ? { stale: true } : {}),
  };
}

/**
 * The supply status implied by an on-hand figure, using the same bands
 * projectInventory applies to its projection (out at zero; critical at
 * <= 2 days — or <= 2 pills for PRN; low at or under the med's reorder
 * threshold; else ok). Null when the on-hand state carries no figure —
 * a loading or unavailable count makes NO status claim. "unknown" when there
 * is no count to rely on. A stale figure is the most there can be, so low,
 * critical and out still stand; only "ok" is withheld.
 */
export function medOnHandStatus(
  view: MedInventoryView,
  onHand: MedOnHand,
): MedInventoryStatus | null {
  if (onHand.kind === "unknown" || onHand.kind === "never-counted") return "unknown";
  if (onHand.kind !== "counted") return null;
  const enough = onHand.stale ? "unknown" : "ok";
  const threshold = Math.max(
    1,
    Math.floor(view.lowThresholdDays ?? DEFAULT_MED_LOW_THRESHOLD_DAYS),
  );
  if (onHand.pillsLeft <= 0) return "out";
  if (onHand.daysLeft !== null) {
    return onHand.daysLeft <= 2
      ? "critical"
      : onHand.daysLeft <= threshold
        ? "low"
        : enough;
  }
  return onHand.pillsLeft <= 2
    ? "critical"
    : onHand.pillsLeft <= threshold
      ? "low"
      : enough;
}

export interface MedSupplyClaim {
  status: MedInventoryStatus;
  alertActive: boolean;
}

/**
 * The supply claim a surface may make about a med — the status band and
 * the reorder-alert state, both implied by the ON-HAND figure (the
 * countdown), never by the view's time-based projection status. The
 * projection burns the scheduled rate by calendar time alone, so days
 * after a count it reads zero for a med whose doses were never recorded
 * Given: wave-4 retest batch 318 showed an "Out of stock" badge and an
 * "Acknowledge reorder" button on forecasts carrying 10 pills / 10 days
 * and 28 pills / 14 days of actual stock. Null when the on-hand state
 * is loading or unavailable (the honest-load rule), so no badge, status
 * line, or reorder button may render from it. A never-counted, unknown or
 * stale count claims "unknown" with no reorder alert. This is the same
 * reclassification summarizeMedSupply applies to the site tallies
 * (PR #261); the forecast card and the chart board read it from here so
 * every surface bands a med the same way.
 */
export function medSupplyClaim(
  view: MedInventoryView,
  onHand: MedOnHand,
  today: string,
): MedSupplyClaim | null {
  const status = medOnHandStatus(view, onHand);
  if (status === null) return null;
  return {
    status,
    alertActive:
      status !== "ok" &&
      status !== "unknown" &&
      (view.reorderAcknowledgedOn == null || view.reorderAcknowledgedOn < today),
  };
}

export const COUNT_UNKNOWN_LABEL = "Count unknown, needs a count";

/** "Marked unknown Fri, Dec 25 · 9:30 AM by Harper Lane: bottle at the pharmacy" */
export function countUnknownNote(mark: MedCountUnknown): string {
  const at = new Date(mark.markedAt);
  const when = Number.isNaN(at.getTime())
    ? ""
    : ` ${formatIsoDay(todayIso(at))} · ${formatCentralTime(at)}`;
  return `Marked unknown${when} by ${mark.markedByName?.trim() || "Staff member"}: ${mark.reason}`;
}

/**
 * The phone's supply line: the countdown, unless there is no count to rely
 * on. Same rule as the desktop surfaces (medOnHand), in the phone's words.
 */
export function supplyCountdown(
  view: MedInventoryView,
  marks: MedDoseMark[],
  today: string,
): MedCountdown {
  const base = medCountdown(view, marks, today);
  if (view.countUnknown) {
    return {
      hasBaseline: false,
      pillsLeft: null,
      daysLeft: null,
      outOfStock: false,
      label: COUNT_UNKNOWN_LABEL,
      countedLabel: base.countedLabel,
    };
  }
  const state = medOnHand(view, marks, today);
  if (state.kind !== "counted" || !state.stale || state.outOfStock) return base;
  return {
    ...base,
    daysLeft: null,
    label: `${formatPillCount(state.pillsLeft)} ${state.pillsLeft === 1 ? "pill" : "pills"} left at most, needs a count`,
  };
}

/** The headline text for an on-hand state — "On hand: N pills" when counted. */
export function onHandHeadline(state: MedOnHand): string {
  if (state.kind === "counted") {
    const label = onHandLabel(state.pillsLeft);
    return state.stale && !state.outOfStock ? `${label} at most, needs a count` : label;
  }
  if (state.kind === "never-counted") return "No count recorded yet";
  if (state.kind === "unknown") return COUNT_UNKNOWN_LABEL;
  if (state.kind === "unavailable") return "On-hand count unavailable";
  return "Loading on-hand count…";
}

/** "14 days left" from the on-hand figure; null when there is no figure or no daily rate. */
export function onHandDaysLeftLabel(state: MedOnHand): string | null {
  if (state.kind !== "counted" || state.daysLeft === null || state.stale) return null;
  return `${state.daysLeft} ${state.daysLeft === 1 ? "day" : "days"} left`;
}

/**
 * The chart Medication board's supply line (after the strength):
 * "On hand: 28 pills · 2 per day · 14 days left". The headline and the
 * days left both come from the on-hand figure; the rate shown is the
 * same rate days-left divides by (the view's dosesPerDay — the newest
 * count's rate), never a second stored figure. No supply claim renders
 * while the views load or after they fail.
 */
export function boardSupplyText(
  display: MedSupplyDisplayState,
  onHand: MedOnHand | null,
  kind: "scheduled" | "prn",
  dosesPerDay: number,
): string {
  const head =
    display.kind === "loading"
      ? "Loading supply…"
      : display.kind === "unavailable"
        ? "Supply count unavailable"
        : display.kind === "unknown"
          ? COUNT_UNKNOWN_LABEL
          : display.kind === "never-counted" || !onHand
          ? "No count recorded yet"
          : onHandHeadline(onHand);
  if (kind !== "scheduled") return `${head} · PRN, no automatic drop`;
  if (onHand?.kind !== "counted") return head;
  const rate = `${head} · ${formatPillCount(dosesPerDay)} per day`;
  return onHand.stale ? rate : `${rate} · ${onHandDaysLeftLabel(onHand) ?? "—"}`;
}

/**
 * The count-entry prefill: the expected figure a fresh count is checked
 * against, i.e. the on-hand figure. Null (an empty box) when there is no
 * figure yet — never the stored row or the projection — and when the count is
 * unknown or stale, so nobody saves the old figure back without counting.
 */
export function countEntryPrefill(state: MedOnHand): number | null {
  return state.kind === "counted" && !state.stale ? state.pillsLeft : null;
}

/** The figure a new count is checked against; a difference needs a note. */
export function countEntryExpected(state: MedOnHand): number | null {
  if (state.kind === "unknown") return state.lastKnown;
  return state.kind === "counted" ? state.pillsLeft : null;
}

function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The only form the scheduled rate may take beside the headline: an
 * explicitly future-framed line derived FROM the on-hand figure, e.g.
 * "At the scheduled rate (2 per day), this supply runs out around
 * Fri, Nov 20." Never a competing current count. Null for PRN, for
 * meds without a figure, and for a med already out.
 */
export function scheduledRateOutlook(
  state: MedOnHand,
  dosesPerDay: number,
  today: string,
): string | null {
  if (state.kind !== "counted" || dosesPerDay <= 0 || state.daysLeft === null) return null;
  if (state.outOfStock || state.stale) return null;
  const runsOutOn = addIsoDays(today, state.daysLeft);
  return `At the scheduled rate (${formatPillCount(dosesPerDay)} per day), this supply runs out around ${formatIsoDay(runsOutOn)}.`;
}

/**
 * T549: THE one explanation of how the on-hand figure moves, rendered on
 * every surface that shows it (chart Medication board, Supply forecast
 * card, Supply forecast page). It must match medCountdown exactly: the
 * figure falls only when a dose is charted Given (plus logged PRN doses
 * and wasted-dose exceptions) — it does NOT drop by itself as calendar
 * days pass. The board used to say "Scheduled meds drop by pills-per-day
 * each calendar day", which contradicted the forecast card.
 */
export const MED_ON_HAND_EXPLANATION =
  "On hand is the last recorded count minus the doses charted Given on the MAR since then. " +
  "Logged PRN doses and wasted doses come off too. " +
  "It does not go down by itself as days pass: a dose that was given but not charted is not taken off. " +
  "Days left and the run-out date assume the scheduled daily rate from today. " +
  "They are not shown when the count is unknown or too old to rely on.";

/** Upper bound on days scanned for uncharted doses (a stale count). */
const UNCHARTED_SCAN_DAYS = 400;

/**
 * T549 (frozen on-hand must not mislead): how many scheduled doses since
 * the last count have NO MAR mark at all — doses the on-hand figure has
 * not been charged for because nobody charted them. Counted only for
 * scheduled meds with a real count record (a baseline the countdown burns
 * from) and a dose schedule; any other med returns 0. A dose is counted
 * when its scheduled moment (Central) is after the count was recorded,
 * not after `nowMs`, on or after the first-dose date/time, and has no
 * mark of any status (Missed / LOA / On hold / Refused are charted and do
 * not count here). T849: a Refused / Held / Wasted record saved without a
 * dose time (this forecast's own form writes those) covers that day's
 * earliest unmarked dose, as it does on the MAR month (buildMarMonth).
 * Display only — it never changes the on-hand figure.
 */
export function unchartedDosesSinceCount(
  view: MedInventoryView,
  marks: readonly MedDoseMark[] | null,
  today: string,
  nowMs: number = Date.now(),
): number {
  if (view.kind !== "scheduled" || !marks) return 0;
  const times = [...new Set(view.doseTimes ?? [])].filter((t) => /^\d{2}:\d{2}$/.test(t)).sort();
  if (times.length === 0) return 0;
  const record = newestCountRecord(view);
  if (!record) return 0;
  const baselineMs = baselineMomentMs({
    countedOn: record.countedOn.slice(0, 10),
    countedAt: record.countedAt ?? null,
  });
  const ownMarks = marks.filter((mark) => mark.medicationId === view.medicationId);
  const charted = new Set(ownMarks.map((mark) => `${mark.doseDate.slice(0, 10)} ${mark.doseTime}`));
  const untimed = new Map<string, number>();
  for (const { occurredOn } of pairMarksWithExceptions(ownMarks, view.doseExceptions ?? []).unpaired) {
    const day = occurredOn.slice(0, 10);
    untimed.set(day, (untimed.get(day) ?? 0) + 1);
  }
  const firstDate = view.firstDoseDate?.slice(0, 10) ?? null;
  const firstTime = view.firstDoseTime ?? null;
  let missing = 0;
  let day = record.countedOn.slice(0, 10);
  for (let i = 0; i < UNCHARTED_SCAN_DAYS && day <= today; i += 1) {
    if (!firstDate || day >= firstDate) {
      for (const time of times) {
        if (firstDate && day === firstDate && firstTime && time < firstTime) continue;
        if (charted.has(`${day} ${time}`)) continue;
        const covered = untimed.get(day) ?? 0;
        if (covered > 0) {
          untimed.set(day, covered - 1);
          continue;
        }
        const at = centralWallTimeMs(day, time);
        if (at > baselineMs && at <= nowMs) missing += 1;
      }
    }
    day = addIsoDays(day, 1);
  }
  return missing;
}

/**
 * The plain note shown under the on-hand figure when doses since the
 * last count are not charted; null when every due dose is charted.
 */
export function unchartedDosesNote(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "1 dose since the last count is not charted yet, so on hand has not gone down for it. Chart it on the MAR, or count the bottle."
    : `${count} doses since the last count are not charted yet, so on hand has not gone down for them. Chart them on the MAR, or count the bottle.`;
}

/** Replaces the note above when those doses could have emptied the bottle. */
export function staleCountNote(count: number): string {
  return `${count} ${count === 1 ? "dose since the last count is" : "doses since the last count are"} not charted, enough to have used up everything on hand. Count the bottle.`;
}

/**
 * T550: the reorder threshold in the SAME unit the status band uses
 * (medOnHandStatus): days left for scheduled meds, pills left for PRN.
 * Scheduled meds also name the pill figure that many days equals, so the
 * status line and the threshold field can never read as two different
 * rules ("reorder at 7 pills" beside "Reorder when days left reach 7").
 */
export function reorderThresholdText(
  view: Pick<MedInventoryView, "kind" | "dosesPerDay" | "lowThresholdDays">,
): string {
  const threshold = Math.max(
    1,
    Math.floor(view.lowThresholdDays ?? DEFAULT_MED_LOW_THRESHOLD_DAYS),
  );
  if (view.kind === "scheduled" && view.dosesPerDay > 0) {
    const pills = Math.ceil(threshold * view.dosesPerDay);
    return `reorder when ${threshold} ${threshold === 1 ? "day is" : "days are"} left (about ${formatPillCount(pills)} ${pills === 1 ? "pill" : "pills"} at ${formatPillCount(view.dosesPerDay)} per day)`;
  }
  return `reorder when ${threshold} ${threshold === 1 ? "pill is" : "pills are"} left`;
}

/** The threshold field's label, in the unit the threshold is measured in. */
export function reorderThresholdFieldLabel(
  view: Pick<MedInventoryView, "kind" | "dosesPerDay">,
): string {
  return view.kind === "scheduled" && view.dosesPerDay > 0
    ? "Reorder when days left reach"
    : "Reorder when pills left reach";
}

/**
 * The detail line for a supply-tally alert row (site page, inventory
 * page). The alert DECISION is the countdown's (the API loads dose
 * marks and classifies through medOnHand — PR #261), but the row's
 * detail still names the labeled recorded count and points at the
 * chart for the on-hand figure itself, so no second current-count
 * number is printed here (Wave 4C).
 */
export function supplyAlertDetail(
  view: Pick<MedInventoryView, "deliveries" | "lastCountedOn" | "countUnknown">,
): string {
  if (view.lastCountedOn === null) return "No count recorded yet";
  if (view.countUnknown) return countUnknownNote(view.countUnknown);
  const recorded = lastRecordedCount(view);
  const base = recorded
    ? recordedCountLabel(recorded)
    : view.lastCountedOn
      ? `Last counted ${formatIsoDay(view.lastCountedOn.slice(0, 10))}`
      : "Count on file";
  return `${base} · on-hand count on the chart`;
}

/** Human-readable countdown, e.g. "24 pills remaining · ~12 days left". */
export function inventoryCountdownLabel(view: MedInventoryView): string {
  const pills = `${view.currentCount} pill${view.currentCount === 1 ? "" : "s"} remaining`;
  if (view.kind === "prn" || view.daysRemaining === null) return `${pills} · PRN`;
  return `${pills} · ~${view.daysRemaining} day${view.daysRemaining === 1 ? "" : "s"} left`;
}

/**
 * The one-line label for a delivery/count record in every count history
 * (chart supply history, mobile Recent counts). A count is an audit
 * record, so the line always names the Individual, the medication, what
 * was expected vs counted when the count disagreed, the variance reason,
 * who recorded it, and when — in human form. The recorder's raw user id
 * is NEVER rendered: when no display name was resolved the line falls
 * back to "Staff member" (the same fallback the hosted name resolution
 * uses elsewhere). Legacy rows without a recorded timestamp show the
 * count date only.
 */
export function deliveryHistoryLabel(
  delivery: MedDeliverySummary,
  context: { medicationName: string; individualName: string },
): string {
  const day = formatIsoDay(delivery.countedOn.slice(0, 10));
  const time = delivery.countedAt ? formatCentralTime(delivery.countedAt) : "";
  const when = time ? `${day} · ${time}` : day;
  const counted = formatPillCount(delivery.remainingPills);
  const hasVariance =
    delivery.expectedPills !== null &&
    delivery.expectedPills !== undefined &&
    Math.round(delivery.expectedPills * 100) !==
      Math.round(delivery.remainingPills * 100);
  const figures = hasVariance
    ? `expected ${formatPillCount(delivery.expectedPills as number)}, counted ${counted}`
    : `${counted} pill${delivery.remainingPills === 1 ? "" : "s"} counted`;
  const reason =
    hasVariance && delivery.varianceReason
      ? ` — ${delivery.varianceReason}`
      : "";
  const perDay =
    delivery.pillsPerDay > 0 ? ` · ${formatPillCount(delivery.pillsPerDay)}/day` : "";
  const recorder = delivery.recordedByName?.trim() || "Staff member";
  return `${when} — ${context.medicationName} for ${context.individualName}: ${figures}${reason}${perDay} · recorded by ${recorder}`;
}

export interface ValidatedDoseExceptionInput {
  kind: DoseExceptionKind;
  pillsAffected: number;
  reason: string;
  occurredOn: string;
}

/** Human label for a dose exception kind, e.g. "Refused". */
export function doseExceptionKindLabel(kind: DoseExceptionKind): string {
  return kind === "refused" ? "Refused" : kind === "held" ? "Held" : "Wasted";
}

/**
 * Shared validator for refused / held / wasted dose exceptions (local +
 * hosted APIs and unit tests). Throws a human-readable Error on the first
 * problem. Rows are insert-only: there is no update/delete path, so this
 * runs exactly once per exception at write time.
 */
export function validateDoseExceptionInput(
  input: AddMedDoseExceptionInput,
  today = todayIso(),
): ValidatedDoseExceptionInput {
  const kind = input.kind;
  if (kind !== "refused" && kind !== "held" && kind !== "wasted") {
    throw new Error("Choose refused, held, or wasted.");
  }
  if (!Number.isInteger(input.pillsAffected) || input.pillsAffected <= 0) {
    throw new Error("Pills affected must be a positive whole number.");
  }
  const reason = input.reason.trim();
  if (!reason) throw new Error("Write the reason for this dose exception.");
  const occurredOn = (input.occurredOn ?? today).slice(0, 10);
  if (occurredOn > today) throw new Error("The exception date cannot be in the future.");
  return { kind, pillsAffected: input.pillsAffected, reason, occurredOn };
}
