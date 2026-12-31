/**
 * workItems.ts — one named pool of open work for the role dashboards and
 * the house hero's per-Individual indicators (founder redesign,
 * 2026-12-07: "show even names of people missing items and coming up
 * items, overdue items").
 *
 * Every item here re-reads a status the product ALREADY computes — no new
 * compliance math, no new data source:
 *
 *  - Requirements and consents: the Requirement status the register and
 *    the Consents register already carry (the same rows the house score
 *    reads, so a person's indicator and the house number agree).
 *  - Health maintenance: the chart's clinical renewals (Current / Due soon
 *    / Overdue — what the chart's Health card shows).
 *  - Appointments: the Appointments calendar rows (open visits past their
 *    date have not been closed out).
 *  - Delegations: delegationStatusForObligation (the Delegations page's
 *    one vocabulary), read from stack.required like that page.
 *
 * Scoping is the caller's job: pass only the Individuals the viewer may
 * see (the existing access model). Items for anyone else are dropped here
 * rather than trusting a store to have scoped them.
 */
import type { Requirement } from "../../domain";
import type { PlanStackView } from "../../data/planStack";
import { delegationStatusForObligation } from "../../data/delegationStatus";
import { gerDeadlines, gerNeedsFollowUp, gerOverdueKinds, gerOverdueText, type GerReport } from "../../data/ger";
import { formatDate } from "../../components";
import { centralTodayIso } from "../../data/menuRecords";

/** Status grammar shared by every list, chip and chart on the dashboards. */
export type WorkStatus = "overdue" | "missing" | "dueSoon" | "upcoming" | "complete";

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  overdue: "Overdue",
  missing: "Missing",
  dueSoon: "Due soon",
  upcoming: "Coming up",
  complete: "Complete",
};

/** Urgency order: lower is more urgent. */
export const WORK_STATUS_RANK: Record<WorkStatus, number> = {
  overdue: 0,
  missing: 1,
  dueSoon: 2,
  upcoming: 3,
  complete: 4,
};

export type WorkType =
  | "requirement"
  | "consent"
  | "health"
  | "appointment"
  | "delegation"
  | "medication"
  | "training"
  | "house"
  | "mar"
  | "event";

export const WORK_TYPE_LABELS: Record<WorkType, string> = {
  requirement: "Requirements",
  consent: "Consents",
  health: "Health maintenance",
  appointment: "Appointments",
  delegation: "Delegations",
  medication: "Medication orders",
  training: "Staff readiness",
  house: "House checks & drills",
  mar: "MAR, counts & shift notes",
  event: "Event reports",
};

/** Where tapping the item goes: always a real page, record or worklist. */
export type DrillTarget =
  | { kind: "requirement"; requirementId: string }
  | { kind: "chart"; individualId: string; section?: string }
  | { kind: "staff"; userId: string; name: string }
  | { kind: "site"; siteId: string }
  | { kind: "controlled_count"; siteId: string }
  | { kind: "page"; page: string };

export interface WorkSubject {
  kind: "individual" | "staff" | "house";
  id: string | null;
  name: string;
}

export interface WorkItem {
  id: string;
  type: WorkType;
  title: string;
  /** Plain-words detail ("Expired Nov 2, 2026", "Visit not closed out"). */
  detail: string;
  subject: WorkSubject;
  siteId: string | null;
  siteName: string;
  status: WorkStatus;
  /** ISO date the item falls (or fell) due, when it has one. */
  dueOn: string | null;
  drill: DrillTarget;
}

export interface IndividualRef {
  id: string;
  name: string;
  site: string;
  siteId?: string | null;
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Appointments inside this many days count as due soon. */
export const APPOINTMENT_DUE_SOON_DAYS = 7;

export function requirementWorkStatus(status: Requirement["status"]): WorkStatus | null {
  if (status === "Overdue" || status === "Expired") return "overdue";
  if (status === "Due soon") return "dueSoon";
  if (status === "Upcoming") return "upcoming";
  if (status === "Compliant") return "complete";
  // Pending review is the reviewer's queue, not the person's status.
  return null;
}

/**
 * Every Individual-level item for the people in scope. `requirements`
 * may already include the scored consent items (consentRequirementItems);
 * those are typed "consent" and drill to the chart's Consents section.
 */
export function individualWorkItems(input: {
  people: IndividualRef[];
  sites: { id: string; name: string }[];
  requirements: Requirement[];
  planStacks: PlanStackView[];
  today: string;
}): WorkItem[] {
  const { people, sites, requirements, planStacks, today } = input;
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const siteIdByName = new Map(sites.map((s) => [s.name, s.id] as const));
  const siteNameById = new Map(sites.map((s) => [s.id, s.name] as const));
  const placeOf = (person: IndividualRef) => {
    const siteId = person.siteId ?? siteIdByName.get(person.site) ?? null;
    return { siteId, siteName: (siteId && siteNameById.get(siteId)) || person.site };
  };
  const items: WorkItem[] = [];

  for (const r of requirements) {
    const person = r.individualId ? byId.get(r.individualId) : undefined;
    // The Individual must be in scope AND the row must be at their house.
    if (!person || person.site !== r.site) continue;
    const status = requirementWorkStatus(r.status);
    if (!status) continue;
    const consent = r.id.startsWith("consent:");
    items.push({
      id: `req:${r.id}`,
      type: consent ? "consent" : "requirement",
      title: r.title,
      detail: consent ? r.status : `${r.category} · ${r.status}`,
      subject: { kind: "individual", id: person.id, name: person.name },
      ...placeOf(person),
      status,
      dueOn: r.due || null,
      drill: consent
        ? { kind: "chart", individualId: person.id, section: "chart-consents" }
        : { kind: "requirement", requirementId: r.id },
    });
  }

  const soon = addDaysIso(today, APPOINTMENT_DUE_SOON_DAYS);
  for (const stack of planStacks) {
    const person = byId.get(stack.individualId);
    if (!person) continue;
    const place = placeOf(person);
    const subject: WorkSubject = { kind: "individual", id: person.id, name: person.name };
    for (const renewal of stack.renewals) {
      items.push({
        id: `renewal:${renewal.id}`,
        type: "health",
        title: renewal.title,
        detail:
          renewal.status === "overdue"
            ? "Renewal overdue"
            : renewal.status === "due_soon"
              ? "Renewal due soon"
              : "Current",
        subject,
        ...place,
        status:
          renewal.status === "overdue" ? "overdue" : renewal.status === "due_soon" ? "dueSoon" : "complete",
        dueOn: renewal.nextDueOn || null,
        drill: { kind: "chart", individualId: person.id, section: "chart-appointments" },
      });
    }
    for (const visit of stack.appointments) {
      if (visit.deletedAt || visit.completedAt) continue;
      const label = [visit.specialty, visit.consultant].filter(Boolean).join(" · ") || "Appointment";
      const status: WorkStatus =
        visit.startsOn < today ? "overdue" : visit.startsOn <= soon ? "dueSoon" : "upcoming";
      items.push({
        id: `appt:${visit.id}`,
        type: "appointment",
        title: label,
        detail: status === "overdue" ? "Visit not closed out" : "Scheduled visit",
        subject,
        ...place,
        status,
        dueOn: visit.startsOn,
        drill: { kind: "chart", individualId: person.id, section: "chart-appointments" },
      });
    }
    for (const view of stack.required) {
      if (view.item.kind !== "delegation") continue;
      const d = delegationStatusForObligation(view.item, { today });
      if (d !== "active" && d !== "pending" && d !== "expired") continue;
      items.push({
        id: `deleg:${stack.individualId}:${view.item.id}`,
        type: "delegation",
        title: view.item.title,
        detail: d === "expired" ? "Delegation expired" : d === "pending" ? "Awaiting signatures" : "Active",
        subject,
        ...place,
        status: d === "expired" ? "overdue" : d === "pending" ? "dueSoon" : "complete",
        dueOn: view.item.expiresOn ?? null,
        drill: { kind: "chart", individualId: person.id },
      });
    }
  }
  return items;
}

/** Most urgent first; inside a status, the oldest / soonest date first. */
export function byUrgency(a: WorkItem, b: WorkItem): number {
  const rank = WORK_STATUS_RANK[a.status] - WORK_STATUS_RANK[b.status];
  if (rank) return rank;
  const ad = a.dueOn ?? "9999-12-31";
  const bd = b.dueOn ?? "9999-12-31";
  if (ad !== bd) return ad.localeCompare(bd);
  return a.subject.name.localeCompare(b.subject.name);
}

export type InsightTone = "overdue" | "dueSoon" | "onTrack";

export interface PersonInsight {
  tone: InsightTone;
  overdue: number;
  dueSoon: number;
  /** The most urgent open item's title, for the chip's accessible text. */
  top: string | null;
}

/**
 * One indicator per person: overdue if anything is overdue or missing,
 * due soon if anything is due soon, otherwise on track.
 */
export function personInsight(items: WorkItem[]): PersonInsight {
  const overdue = items.filter((i) => i.status === "overdue" || i.status === "missing");
  const dueSoon = items.filter((i) => i.status === "dueSoon");
  const open = [...overdue, ...dueSoon].sort(byUrgency);
  return {
    tone: overdue.length ? "overdue" : dueSoon.length ? "dueSoon" : "onTrack",
    overdue: overdue.length,
    dueSoon: dueSoon.length,
    top: open[0]?.title ?? null,
  };
}

/** Group items by subject id (people with no items are absent). */
export function itemsBySubject(items: WorkItem[]): Map<string, WorkItem[]> {
  const map = new Map<string, WorkItem[]>();
  for (const item of items) {
    const key = item.subject.id ?? item.subject.name;
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  return map;
}

export function insightText(insight: PersonInsight): string {
  if (insight.tone === "overdue") return `${insight.overdue} overdue`;
  if (insight.tone === "dueSoon") return `${insight.dueSoon} due soon`;
  return "On track";
}

// ───────────────────────── Staff, house and operations ─────────────────────────

export interface StaffRef {
  id: string;
  name: string;
  siteId: string | null;
  roleKey: string;
}

/** The slice of a staff readiness verdict the staff items read. */
export interface StaffVerdictRef {
  verdict: "ready" | "not_ready";
  reasons: { id: string; source: string; label: string; detail: string }[];
  requirements: { requirement: { id: string; label: string }; status: string; dueOn: string | null }[];
}

/**
 * Staff readiness, by name: every unmet reason on a NOT READY verdict
 * (missing, or overdue when its due date has passed) plus readiness
 * requirements due soon. Read from the ONE readiness engine — the same
 * verdict the Staff list and My Compliance show.
 */
export function staffWorkItems(input: {
  staff: StaffRef[];
  sites: { id: string; name: string }[];
  verdicts: ReadonlyMap<string, StaffVerdictRef>;
  today: string;
}): WorkItem[] {
  const siteName = new Map(input.sites.map((s) => [s.id, s.name] as const));
  const items: WorkItem[] = [];
  for (const member of input.staff) {
    if (!member.siteId || !siteName.has(member.siteId)) continue;
    const verdict = input.verdicts.get(member.id);
    if (!verdict) continue;
    const subject: WorkSubject = { kind: "staff", id: member.id, name: member.name };
    const place = { siteId: member.siteId, siteName: siteName.get(member.siteId) ?? "" };
    const drill: DrillTarget = { kind: "staff", userId: member.id, name: member.name };
    const dueById = new Map(verdict.requirements.map((r) => [r.requirement.id, r] as const));
    for (const reason of verdict.verdict === "not_ready" ? verdict.reasons : []) {
      const row = reason.id.startsWith("requirement:") ? dueById.get(reason.id.slice(12)) : undefined;
      // The readiness engine may carry a full timestamp; work items hold
      // a plain ISO day so comparisons and labels read the same everywhere.
      const dueOn = row?.dueOn ? row.dueOn.slice(0, 10) : null;
      items.push({
        id: `staff:${member.id}:${reason.id}`,
        type: "training",
        title: reason.label,
        detail: reason.detail,
        subject,
        ...place,
        status: dueOn && dueOn < input.today ? "overdue" : "missing",
        dueOn,
        drill,
      });
    }
    for (const row of verdict.requirements) {
      if (row.status !== "due_soon") continue;
      items.push({
        id: `staff:${member.id}:due:${row.requirement.id}`,
        type: "training",
        title: row.requirement.label,
        detail: "Due soon",
        subject,
        ...place,
        status: "dueSoon",
        dueOn: row.dueOn ? row.dueOn.slice(0, 10) : null,
        drill,
      });
    }
    if (verdict.verdict === "ready" && !verdict.requirements.some((r) => r.status === "due_soon")) {
      items.push({
        id: `staff:${member.id}:ready`,
        type: "training",
        title: "Ready to work",
        detail: "READY",
        subject,
        ...place,
        status: "complete",
        dueOn: null,
        drill,
      });
    }
  }
  return items;
}

/** Site-wide register rows (person "Site-wide") belong to the house. */
export function siteWideWorkItems(input: {
  sites: { id: string; name: string }[];
  requirements: Requirement[];
}): WorkItem[] {
  const siteId = new Map(input.sites.map((s) => [s.name, s.id] as const));
  const items: WorkItem[] = [];
  for (const r of input.requirements) {
    if (r.person !== "Site-wide") continue;
    const id = siteId.get(r.site);
    const status = requirementWorkStatus(r.status);
    if (!id || !status) continue;
    items.push({
      id: `req:${r.id}`,
      type: "requirement",
      title: r.title,
      detail: `${r.category} · ${r.status}`,
      subject: { kind: "house", id, name: r.site },
      siteId: id,
      siteName: r.site,
      status,
      dueOn: r.due || null,
      drill: { kind: "requirement", requirementId: r.id },
    });
  }
  return items;
}

/** House checks & drills (the Site detail due list rows). */
export function houseCheckItems(
  site: { id: string; name: string },
  rows: { id: string; title: string; detail: string; overdue: boolean }[],
): WorkItem[] {
  return rows.map((row) => ({
    id: `house:${site.id}:${row.id}`,
    type: "house" as const,
    title: row.title,
    detail: row.detail,
    subject: { kind: "house" as const, id: site.id, name: site.name },
    siteId: site.id,
    siteName: site.name,
    status: row.overdue ? ("overdue" as const) : ("dueSoon" as const),
    dueOn: null,
    drill: { kind: "site" as const, siteId: site.id },
  }));
}

/** Today's MAR doses past their window and missing shift notes, by name. */
export function siteDueWorkItems(
  site: { id: string; name: string },
  due: {
    items: {
      id: string;
      kind: string;
      severity: string;
      individualId: string;
      individualName: string;
      title: string;
      line2: string;
      line3?: string;
      shift?: { staffName: string; serviceDate: string };
      med?: { doseDate: string };
    }[];
  },
  people: IndividualRef[],
): WorkItem[] {
  const person = new Map(people.map((p) => [p.id, p] as const));
  return due.items.map((row) => {
    const who = person.get(row.individualId);
    if (row.kind === "controlled_count") {
      return {
        id: `due:${site.id}:${row.id}`,
        type: "mar" as const,
        title: row.title,
        detail: who ? row.line2 : [row.line2, row.line3].filter(Boolean).join(". "),
        subject: who
          ? { kind: "individual" as const, id: who.id, name: who.name }
          : { kind: "house" as const, id: site.id, name: site.name },
        siteId: site.id,
        siteName: site.name,
        status: row.severity === "overdue" ? ("overdue" as const) : ("dueSoon" as const),
        dueOn: null,
        drill: { kind: "controlled_count" as const, siteId: site.id },
      };
    }
    return {
      id: `due:${site.id}:${row.id}`,
      type: "mar" as const,
      title: row.title,
      detail: row.kind === "medication" ? "Dose past its window with no MAR mark" : row.shift?.staffName
        ? `Shift note owed by ${row.shift.staffName}`
        : row.line2,
      subject: { kind: "individual" as const, id: who?.id ?? null, name: row.individualName },
      siteId: site.id,
      siteName: site.name,
      status: row.severity === "overdue" ? ("overdue" as const) : ("dueSoon" as const),
      dueOn: row.med?.doseDate ?? row.shift?.serviceDate ?? null,
      drill: who
        ? { kind: "chart" as const, individualId: who.id }
        : { kind: "site" as const, siteId: site.id },
    };
  });
}

/** Event reports awaiting a decision, or approved with follow-up open. */
export function eventWorkItems(input: {
  reports: GerReport[];
  now?: Date;
  sites: { id: string; name: string }[];
  people: IndividualRef[];
}): WorkItem[] {
  const siteName = new Map(input.sites.map((s) => [s.id, s.name] as const));
  const person = new Map(input.people.map((p) => [p.id, p] as const));
  const items: WorkItem[] = [];
  for (const report of input.reports) {
    if (!siteName.has(report.siteId)) continue;
    const awaiting = report.status === "submitted";
    const followUp = gerNeedsFollowUp(report, input.now);
    if (!awaiting && !followUp) continue;
    const who = person.get(report.individualId);
    const picked = followUp ? report.resolutionDueOn : null;
    const overdue = gerOverdueKinds(report, input.now).length > 0;
    // Overdue: since the first deadline missed. Otherwise the picked date.
    const missed = gerDeadlines(report, input.now)
      .filter((d) => d.state === "overdue")
      .map((d) => centralTodayIso(new Date(d.dueAt)));
    const dueOn = [...missed, ...(picked ? [picked] : [])].sort()[0] ?? null;
    items.push({
      id: `ger:${report.id}`,
      type: "event",
      title: `${report.eventType} · ${formatDate(report.eventDate)}`,
      detail: (awaiting ? "Event report awaiting review" : "Follow-up still open") + gerOverdueText(report, input.now),
      subject: who
        ? { kind: "individual", id: who.id, name: who.name }
        : { kind: "house", id: report.siteId, name: siteName.get(report.siteId) ?? "" },
      siteId: report.siteId,
      siteName: siteName.get(report.siteId) ?? "",
      status: overdue ? "overdue" : "dueSoon",
      dueOn,
      drill: { kind: "site", siteId: report.siteId },
    });
  }
  return items;
}

/** Medication orders a nurse must review: drafts, expiring, expired. */
export function medicationOrderItems(input: {
  orders: {
    id: string;
    individualId: string;
    medicationName: string;
    status: string;
    endReviewDate: string | null;
  }[];
  expiryOf: (order: never) => string;
  people: IndividualRef[];
  sites: { id: string; name: string }[];
}): WorkItem[] {
  const person = new Map(input.people.map((p) => [p.id, p] as const));
  const siteIdByName = new Map(input.sites.map((s) => [s.name, s.id] as const));
  const items: WorkItem[] = [];
  for (const order of input.orders) {
    const who = person.get(order.individualId);
    if (!who) continue;
    let status: WorkStatus | null = null;
    let detail = "";
    if (order.status === "draft") {
      status = "dueSoon";
      detail = "Draft order to review and activate";
    } else if (order.status === "active") {
      const expiry = input.expiryOf(order as never);
      if (expiry === "expired") {
        status = "overdue";
        detail = "Order past its review date";
      } else if (expiry === "expiring") {
        status = "dueSoon";
        detail = "Order review coming due";
      }
    }
    if (!status) continue;
    const siteId = who.siteId ?? siteIdByName.get(who.site) ?? null;
    items.push({
      id: `order:${order.id}`,
      type: "medication",
      title: order.medicationName || "Medication order",
      detail,
      subject: { kind: "individual", id: who.id, name: who.name },
      siteId,
      siteName: who.site,
      status,
      dueOn: order.endReviewDate,
      drill: { kind: "page", page: "Medication orders" },
    });
  }
  return items;
}
