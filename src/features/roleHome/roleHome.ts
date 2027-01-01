/**
 * roleHome.ts — pure tallies behind the role homes (founder order,
 * 2026-12-07: "Managers and Nurses will also need a customized donut
 * dashboard of their own to track relevant items just like HR only if
 * they don't already have.").
 *
 * Every tally here re-reads a status the product ALREADY computes and
 * only counts it — no new compliance math, no new data source:
 *
 *  - Health maintenance (annual physical, dental, vision): the chart's
 *    clinical renewals (planStack ClinicalRenewalView.status — the same
 *    Current / Due soon / Overdue the chart's Health card shows).
 *  - Immunizations: the flu-shot clinical renewal plus the next-due date
 *    on each vaccine's latest Health-tracking immunization entry
 *    (isImmunizationOverdue — the rule the overdue-immunization alert uses).
 *  - Appointments: the caseload rows the Appointments page reads.
 *  - Medication orders: orderExpiry / draft status (MedicationOrdersPage).
 *  - Delegations: delegationStatusForObligation (one status vocabulary).
 *  - Event reports: gerQueue (GerDashboardSections' rule).
 *  - House work: siteOperationalDue rows (the Site detail due list).
 *
 * Scoping is the caller's job and uses the existing access model only:
 * the caller passes the viewer's visible sites (sitesVisibleTo) and the
 * Individuals living there; tallies here drop anything outside that set
 * rather than trusting a store to have scoped it.
 *
 * Status grammar matches the house donuts: Current / Due soon / Overdue,
 * always carried as text with counts, never color alone.
 */

import { METER_COLORS } from "../../components/meterTones";
import type { ClinicalRenewalKind, PlanStackView } from "../../data/planStack";
import type { HealthTrackEntry } from "../../data/healthTrack";
import { isImmunizationOverdue } from "../../data/healthTrack";
import type { GerReport } from "../../data/ger";
import { gerOverdueKinds, gerQueue } from "../../data/ger";
import { orderExpiry } from "../../data/medicationOrders";
import type { MedicationOrderView, MedDoseMark } from "../../data/types";
import { delegationStatusForObligation } from "../../data/delegationStatus";
import type { ComplianceSegment } from "../personalCompliance/personalCompliance";

export type RoleHomeKind = "house_manager" | "nurse";

/**
 * Which role home (if any) the signed-in role lands on. Only the two
 * site-scoped care roles get one: agency-wide roles (administrator,
 * program manager, HR, auditor) keep today's Overview unchanged, and
 * HR already has its Command Center.
 */
export function roleHomeKind(roleKey: string | null | undefined): RoleHomeKind | null {
  if (roleKey === "house_manager") return "house_manager";
  if (roleKey === "nurse") return "nurse";
  return null;
}

export interface NextDue {
  /** Whose item it is (an Individual, a house, a vaccine). */
  label: string;
  /** ISO date the item falls due (or fell due, when overdue). */
  date: string;
  /** The Individual it is about, for opening their chart. */
  individualId?: string;
}

/** One donut's worth of counts. */
export interface StatusTally {
  current: number;
  dueSoon: number;
  overdue: number;
  total: number;
  /** The earliest not-current item (overdue first), for next-due text. */
  next: NextDue | null;
}

export const EMPTY_TALLY: StatusTally = { current: 0, dueSoon: 0, overdue: 0, total: 0, next: null };

type Bucket = "current" | "dueSoon" | "overdue";

function tallyOf(rows: { bucket: Bucket; label: string; date: string | null; individualId?: string }[]): StatusTally {
  const t = { current: 0, dueSoon: 0, overdue: 0, total: rows.length };
  for (const row of rows) t[row.bucket] += 1;
  const open = rows
    .filter((row) => row.bucket !== "current" && row.date)
    .sort((a, b) => (a.date as string).localeCompare(b.date as string));
  const first = open[0];
  return { ...t, next: first ? { label: first.label, date: first.date as string, individualId: first.individualId } : null };
}

/**
 * Donut segments in the house-donut palette (personalComplianceSegments'
 * colors), with labels the caller can rename for the measure.
 */
export function tallySegments(
  tally: StatusTally,
  labels: Partial<Record<ComplianceSegment["key"], string>> = {},
): ComplianceSegment[] {
  return [
    { key: "current", label: labels.current ?? "Current", count: tally.current, color: METER_COLORS.good },
    { key: "dueSoon", label: labels.dueSoon ?? "Due soon", count: tally.dueSoon, color: METER_COLORS.due },
    {
      key: "missingOrExpired",
      label: labels.missingOrExpired ?? "Overdue",
      count: tally.overdue,
      color: METER_COLORS.missing,
    },
  ];
}

function inScope(stacks: PlanStackView[], individualIds: ReadonlySet<string>) {
  return stacks.filter((stack) => individualIds.has(stack.individualId));
}

// ───────────────────────── Health maintenance ─────────────────────────

export const HEALTH_MAINTENANCE_MEASURES: {
  kind: Extract<ClinicalRenewalKind, "annual_physical" | "dental" | "vision">;
  title: string;
}[] = [
  { kind: "annual_physical", title: "Annual physicals" },
  { kind: "dental", title: "Dental exams" },
  { kind: "vision", title: "Vision exams" },
];

/**
 * One clinical-renewal kind across the Individuals in scope, read from
 * the chart's own renewal status so this tile and the chart agree.
 */
export function renewalTally(
  stacks: PlanStackView[],
  individualIds: ReadonlySet<string>,
  kind: ClinicalRenewalKind,
): StatusTally {
  const rows = inScope(stacks, individualIds).flatMap((stack) =>
    stack.renewals
      .filter((renewal) => renewal.kind === kind)
      .map((renewal) => ({
        bucket: (renewal.status === "overdue"
          ? "overdue"
          : renewal.status === "due_soon"
            ? "dueSoon"
            : "current") as Bucket,
        label: stack.individualName,
        date: renewal.nextDueOn,
        individualId: stack.individualId,
      })),
  );
  return tallyOf(rows);
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Immunizations count as due soon inside this many days of the next dose. */
export const IMMUNIZATION_DUE_SOON_DAYS = 30;

/**
 * Immunizations across the Individuals in scope: each Individual's
 * flu-shot renewal (chart status) plus, per vaccine, the LATEST
 * Health-tracking immunization entry's next-due date. A vaccine with no
 * next-due date recorded has no dose scheduled and counts as current.
 * Overdue uses isImmunizationOverdue, the same rule as the alert.
 */
export function immunizationTally(
  stacks: PlanStackView[],
  individualIds: ReadonlySet<string>,
  entriesByIndividual: ReadonlyMap<string, HealthTrackEntry[]>,
  today: string,
  now: Date = new Date(),
): StatusTally {
  const rows: { bucket: Bucket; label: string; date: string | null; individualId: string }[] = [];
  for (const stack of inScope(stacks, individualIds)) {
    for (const renewal of stack.renewals.filter((r) => r.kind === "flu_shot")) {
      rows.push({
        bucket: renewal.status === "overdue" ? "overdue" : renewal.status === "due_soon" ? "dueSoon" : "current",
        label: `${stack.individualName} · ${renewal.title}`,
        date: renewal.nextDueOn,
        individualId: stack.individualId,
      });
    }
  }
  const horizon = addDaysIso(today, IMMUNIZATION_DUE_SOON_DAYS);
  for (const [individualId, entries] of entriesByIndividual) {
    if (!individualIds.has(individualId)) continue;
    const shots = entries.filter((e) => e.kind === "immunization");
    const latest = new Map<string, HealthTrackEntry>();
    for (const entry of shots) {
      const vaccine = (entry.details.vaccineName ?? "").trim().toLowerCase();
      const prior = latest.get(vaccine);
      if (!prior || entry.occurredOn > prior.occurredOn) latest.set(vaccine, entry);
    }
    const name =
      stacks.find((s) => s.individualId === individualId)?.individualName ?? "An Individual";
    for (const entry of latest.values()) {
      const due = entry.details.nextDueOn || null;
      const bucket: Bucket = isImmunizationOverdue(entry, shots, now)
        ? "overdue"
        : due && due <= horizon
          ? "dueSoon"
          : "current";
      rows.push({
        bucket,
        label: `${name} · ${entry.details.vaccineName || "Immunization"}`,
        date: due,
        individualId,
      });
    }
  }
  return tallyOf(rows);
}

// ───────────────────────────── Appointments ─────────────────────────────

export interface AppointmentTally {
  /** Scheduled (not completed) visits from today through the next 6 days. */
  thisWeek: number;
  /** Scheduled visits whose date has passed with no completion recorded. */
  awaitingCloseOut: number;
  next: NextDue | null;
}

export function appointmentTally(
  stacks: PlanStackView[],
  individualIds: ReadonlySet<string>,
  today: string,
): AppointmentTally {
  const weekEnd = addDaysIso(today, 6);
  const open = inScope(stacks, individualIds).flatMap((stack) =>
    stack.appointments
      .filter((a) => !a.deletedAt && !a.completedAt)
      .map((a) => ({ name: stack.individualName, date: a.startsOn })),
  );
  const upcoming = open
    .filter((a) => a.date >= today && a.date <= weekEnd)
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    thisWeek: upcoming.length,
    awaitingCloseOut: open.filter((a) => a.date < today).length,
    next: upcoming[0] ? { label: upcoming[0].name, date: upcoming[0].date } : null,
  };
}

// ─────────────────────────── Medication orders ───────────────────────────

export interface OrderReviewTally {
  /** Draft orders waiting for a nurse to review and activate. */
  drafts: number;
  /** Active orders inside the review lead window. */
  expiring: number;
  /** Active orders past their end / review date. */
  expired: number;
  /** Active orders with no review due. */
  ok: number;
}

export function orderReviewTally(
  orders: Pick<MedicationOrderView, "status" | "endReviewDate" | "individualId">[],
  individualIds: ReadonlySet<string>,
  today: string,
): OrderReviewTally {
  const t: OrderReviewTally = { drafts: 0, expiring: 0, expired: 0, ok: 0 };
  for (const order of orders) {
    if (!individualIds.has(order.individualId)) continue;
    if (order.status === "draft") t.drafts += 1;
    else if (order.status === "active") {
      const expiry = orderExpiry(order, today);
      if (expiry === "expired") t.expired += 1;
      else if (expiry === "expiring") t.expiring += 1;
      else t.ok += 1;
    }
  }
  return t;
}

// ─────────────────────────────── MAR today ───────────────────────────────

/**
 * Today's MAR picture: marks recorded today split into on time / late /
 * missed, plus scheduled doses past their window with no mark at all
 * (getSiteDueItems' medCount — the Site detail due list's number).
 */
export function marTodayTally(marks: Pick<MedDoseMark, "status" | "late">[], unmarkedPastWindow: number): StatusTally {
  let current = 0;
  let late = 0;
  let missed = 0;
  for (const mark of marks) {
    if (mark.status === "missed") missed += 1;
    else if (mark.late) late += 1;
    else current += 1;
  }
  const overdue = missed + unmarkedPastWindow;
  return { current, dueSoon: late, overdue, total: current + late + overdue, next: null };
}

// ────────────────────────────── Delegations ──────────────────────────────

export interface DelegationTally {
  active: number;
  pending: number;
  expired: number;
}

export function delegationTally(
  stacks: PlanStackView[],
  individualIds: ReadonlySet<string>,
  today: string,
  delegationsExpire = false,
): DelegationTally {
  const t: DelegationTally = { active: 0, pending: 0, expired: 0 };
  for (const stack of inScope(stacks, individualIds)) {
    // The Delegations page lists stack.required; read the same rows.
    for (const view of stack.required) {
      if (view.item.kind !== "delegation") continue;
      const status = delegationStatusForObligation(view.item, { today, delegationsExpire });
      if (status === "active") t.active += 1;
      else if (status === "pending") t.pending += 1;
      else if (status === "expired") t.expired += 1;
    }
  }
  return t;
}

// ───────────────────────────── Event reports ─────────────────────────────

export interface GerTally {
  awaitingReview: number;
  /** Approved, follow-up not resolved. Never also counted as awaiting review. */
  followUpOpen: number;
  /** Approval, follow-up or closing past its deadline. */
  overdue: number;
}

export function gerTally(
  reports: GerReport[],
  siteIds: ReadonlySet<string>,
  now: Date = new Date(),
): GerTally {
  const scoped = reports.filter((r) => siteIds.has(r.siteId));
  return {
    awaitingReview: scoped.filter((r) => gerQueue(r, now) === "review").length,
    followUpOpen: scoped.filter((r) => gerQueue(r, now) === "followUp").length,
    overdue: scoped.filter((r) => gerOverdueKinds(r, now).length > 0).length,
  };
}

// ───────────────────────────── House work due ─────────────────────────────

export interface OperationalDueRow {
  title: string;
  overdue: boolean;
}

/** Open house work grouped by kind (weekly checklist, drills, safety, QA). */
export function houseWorkTally(rows: OperationalDueRow[]): {
  title: string;
  open: number;
  overdue: number;
}[] {
  const byTitle = new Map<string, { title: string; open: number; overdue: number }>();
  for (const row of rows) {
    const entry = byTitle.get(row.title) ?? { title: row.title, open: 0, overdue: 0 };
    entry.open += 1;
    if (row.overdue) entry.overdue += 1;
    byTitle.set(row.title, entry);
  }
  return [...byTitle.values()];
}

/** "Dec 9, 2026" — date text for next-due lines (UTC, so no day drift). */
export function formatIsoDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
