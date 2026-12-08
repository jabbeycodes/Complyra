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
  mar: "MAR & shift notes",
  event: "Event reports",
};

/** Where tapping the item goes: always a real page, record or worklist. */
export type DrillTarget =
  | { kind: "requirement"; requirementId: string }
  | { kind: "chart"; name: string; section?: string }
  | { kind: "staff"; userId: string; name: string }
  | { kind: "site"; siteId: string }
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
  const byName = new Map(people.map((p) => [p.name, p] as const));
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const siteIdByName = new Map(sites.map((s) => [s.name, s.id] as const));
  const siteNameById = new Map(sites.map((s) => [s.id, s.name] as const));
  const placeOf = (person: IndividualRef) => {
    const siteId = person.siteId ?? siteIdByName.get(person.site) ?? null;
    return { siteId, siteName: (siteId && siteNameById.get(siteId)) || person.site };
  };
  const items: WorkItem[] = [];

  for (const r of requirements) {
    const person = byName.get(r.person);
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
        ? { kind: "chart", name: person.name, section: "chart-consents" }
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
        drill: { kind: "chart", name: person.name, section: "chart-appointments" },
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
        drill: { kind: "chart", name: person.name, section: "chart-appointments" },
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
        drill: { kind: "chart", name: person.name },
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
