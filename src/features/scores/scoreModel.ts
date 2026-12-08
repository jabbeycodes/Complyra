/**
 * scoreModel.ts — THE compliance score model (founder spec, 2026-12-07):
 *
 *   "The compliance score is TWO different scores":
 *    1. AGENCY score — the agency's own internal expectations: weekly HM
 *       checklists (with their service logs), the agency's monthly drill
 *       schedule, the monthly site review, the monthly QA walk-through
 *       being done, and the walk-through items that are agency practice.
 *    2. DMH score — what a Missouri DMH certification surveyor looks for
 *       (9 CSR 45-5.010(4), OLC Individual Record + Environmental
 *       checklists): the requirement register (ISP acknowledgments,
 *       nursing delegations, behavior-plan training, drills, required
 *       forms, equipment checks), consents and rights, annual physical /
 *       dental / vision / flu immunization / annual medication & equipment
 *       orders, the DMH drill minimums (fire + disaster drill every
 *       quarter, a medical-emergency drill every 6 months, a drill within
 *       7 days of a move-in), monthly home-safety reports, adaptive
 *       equipment logs, and the walk-through items a standard covers.
 *   plus 3. the QUALITY ASSURANCE score — every digitized line of the
 *       agency's QA review, AUTO lines live from records and CHECK lines
 *       from the latest walk-through (qaCatalog.ts).
 *
 * ONE module builds every item for every surface, so a house shows the
 * same numbers on its page, on the dashboards, and anywhere else. Within
 * each score there is ONE pool (T43): the score is met ÷ every item in
 * the pool, items awaiting review or still open count as not yet met
 * (T44), and `basis` states the arithmetic in plain words.
 *
 * Item states:
 *   met       — in place / current.
 *   expiring  — still current but due again within the warning window;
 *               counts as met, listed as "due soon".
 *   open      — due and not yet done, or awaiting review; not met.
 *   missing   — overdue, expired, failed, or no record; not met.
 * An obligation joins a pool once it is due or done ("enters when due"),
 * so the first days of a month never dent a score for work not yet due.
 * N/A walk-through answers are not in any pool.
 *
 * Honest load: each score lists the inputs it needs. Until all are in,
 * the pool carries no figures (scoreText "Loading…" / "Unavailable"), so
 * a partial number is never shown as the score.
 *
 * Filter-down: `scoreRollup` slices ONE item list at any level — every
 * house in the viewer's caseload combined, one house, one Individual —
 * so a filtered number is always a true subset of the roll-up, and the
 * missing-items list is available at every level.
 */
import type { Requirement } from "../../domain";
import type { ConsentScoreInput } from "../overview/consentCompliance";
import type { PlanStackView, ClinicalRenewalKind } from "../../data/planStack";
import type { HmWeeklyChecklist } from "../../data/types";
import {
  drillComplete,
  equipmentLogComplete,
  monthDueOn,
  safetyComplete,
  type AdaptiveEquipment,
  type EmergencyDrill,
  type EquipmentMonthLog,
  type HomeSafetyReport,
  type MonthlyDueSettings,
} from "../../data/monthlyChecks";
import { drillScheduleYearSummary } from "../../data/drillSchedule";
import { deadlineMondayIso, deadlinePassed } from "../../data/hmChecklist";
import {
  checkVerdict,
  currentQaCheck,
  periodLabel,
  previousPeriod,
  qaCheckPeriodOf,
  responseKey,
  type QaSiteCheck,
} from "../../data/qaSiteChecks";
import { QA_ITEM_BY_ID } from "../../data/qaAudit";
import { QA_DIGITAL_ITEMS, isVehicleItem, type QaAutoRule } from "./qaCatalog";

export type ScoreKind = "agency" | "dmh" | "qa";
export type ItemState = "met" | "expiring" | "open" | "missing";

export const SCORE_LABELS: Record<ScoreKind, { title: string; short: string; about: string }> = {
  agency: {
    title: "Agency score",
    short: "Agency",
    about: "The agency's own routines: weekly checklists and service logs, the monthly drill schedule, site reviews, and QA walk-throughs.",
  },
  dmh: {
    title: "DMH score",
    short: "DMH",
    about: "What a DMH surveyor checks: plans, acknowledgments, consents and rights, annual health items, drills, safety checks, and equipment.",
  },
  qa: {
    title: "Quality Assurance score",
    short: "QA",
    about: "Every line of the agency's QA review: computed from records where ComplyRer can, and from the latest walk-through for the rest.",
  },
};

export type ScoreSource =
  | "requirements"
  | "consents"
  | "clinical"
  | "drills"
  | "safety"
  | "equipment"
  | "checklists"
  | "site-review"
  | "qa-walkthrough"
  | "qa-record";

export interface ScoreItem {
  id: string;
  kind: ScoreKind;
  siteId: string;
  siteName: string;
  individualId: string | null;
  individualName: string | null;
  title: string;
  /** Why it stands where it does, in plain words ("Overdue since 2026-10-01"). */
  detail: string;
  state: ItemState;
  /** ISO date the item falls (or fell) due, when it has one. */
  due: string | null;
  source: ScoreSource;
  /** Requirement-register category, for register-sourced items. */
  category?: string;
  cite?: string;
}

export type Loadable<T> =
  | { state: "ready"; value: T }
  | { state: "loading" }
  | { state: "error" }
  /** The viewer's role cannot see this source: it is left out and the basis says so. */
  | { state: "excluded" };

export interface ScoreSite {
  id: string;
  name: string;
}

export interface ScoreIndividual {
  id: string;
  name: string;
  siteId: string;
  photoUrl?: string | null;
  /** Program enrollment / move-in date (profile.enrolledOn). */
  enrolledOn?: string | null;
}

export interface ScoreInputs {
  today: string;
  now?: Date;
  sites: ScoreSite[];
  individuals: ScoreIndividual[];
  requirements: Requirement[];
  consent: ConsentScoreInput;
  planStacks: PlanStackView[];
  monthly: {
    equipment: AdaptiveEquipment[];
    equipmentLogs: EquipmentMonthLog[];
    drills: EmergencyDrill[];
    safetyReports: HomeSafetyReport[];
  };
  monthlyDue: MonthlyDueSettings;
  /** siteId → monthly site review in place (siteReview.isSiteReviewInPlace). */
  siteReviewInPlace: ReadonlyMap<string, boolean>;
  checklists: Loadable<HmWeeklyChecklist[]>;
  qaChecks: Loadable<QaSiteCheck[]>;
  trips: Loadable<{ siteId: string; date: string }[]>;
}

// ───────────────────────────── helpers ─────────────────────────────

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthsBack(period: string, count: number): string[] {
  const out: string[] = [];
  let p = period;
  for (let i = 0; i < count; i++) {
    out.push(p);
    p = previousPeriod(p);
  }
  return out;
}

const REQUIREMENT_STATE: Record<string, ItemState> = {
  Compliant: "met",
  "Due soon": "open",
  Upcoming: "open",
  "Pending review": "open",
  Overdue: "missing",
  Expired: "missing",
};

const RENEWAL_TITLES: Partial<Record<ClinicalRenewalKind, string>> = {
  annual_physical: "Annual physical",
  dental: "Annual dental exam",
  vision: "Annual vision exam",
  flu_shot: "Flu immunization",
  physician_orders: "Medication & equipment orders (annual)",
};

const RENEWAL_CITE: Partial<Record<ClinicalRenewalKind, string>> = {
  annual_physical: "9 CSR 45-5.010(4)(H)3",
  dental: "9 CSR 45-5.010(4)(H)4",
  vision: "9 CSR 45-5.010(4)(H)4",
  flu_shot: "9 CSR 45-5.010(4)(H)10",
  physician_orders: "9 CSR 45-5.010(4)(H)14",
};

const DISASTER_DRILLS = new Set(["tornado", "earthquake", "intruder", "severe_weather"]);

function quarterOf(period: string): { year: number; q: number; start: string; end: string } {
  const [y, m] = period.split("-").map(Number);
  const q = Math.floor((m - 1) / 3) + 1;
  const startMonth = (q - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(Date.UTC(y, endMonth, 0)).getUTCDate();
  return {
    year: y,
    q,
    start: `${y}-${String(startMonth).padStart(2, "0")}-01`,
    end: `${y}-${String(endMonth).padStart(2, "0")}-${lastDay}`,
  };
}

function individualKey(siteName: string, personName: string) {
  return `${siteName}\u0000${personName}`;
}

// ───────────────────────────── builders ─────────────────────────────

/**
 * Every scored item for every site in `inputs.sites`, across all three
 * scores. Items whose source has not loaded are simply absent — the
 * pool's load state (scoreLoad) is what tells surfaces not to show a
 * figure yet.
 */
export function buildScoreItems(inputs: ScoreInputs): ScoreItem[] {
  const items: ScoreItem[] = [];
  const { today } = inputs;
  const now = inputs.now ?? new Date();
  const period = qaCheckPeriodOf(today);
  const siteById = new Map(inputs.sites.map((s) => [s.id, s]));
  const siteByName = new Map(inputs.sites.map((s) => [s.name, s]));
  const people = inputs.individuals.filter((p) => siteById.has(p.siteId));
  const personByKey = new Map(
    people.map((p) => [individualKey(siteById.get(p.siteId)!.name, p.name), p]),
  );
  const personById = new Map(people.map((p) => [p.id, p]));

  const push = (item: Omit<ScoreItem, "individualId" | "individualName"> & { individualId?: string | null; individualName?: string | null }) =>
    items.push({ individualId: null, individualName: null, ...item });

  // ── DMH: the requirement register + scored consents (the T43 house pool) ──
  const pool: Requirement[] = [
    ...inputs.requirements,
    ...(inputs.consent.kind === "ready" ? inputs.consent.items : []),
  ];
  for (const r of pool) {
    const site = siteByName.get(r.site);
    if (!site) continue;
    const person = personByKey.get(individualKey(site.name, r.person));
    const state = REQUIREMENT_STATE[r.status] ?? "open";
    push({
      id: `req:${r.id}`,
      kind: "dmh",
      siteId: site.id,
      siteName: site.name,
      individualId: person?.id ?? null,
      individualName: person?.name ?? (r.person || null),
      title: r.title,
      detail: r.category === "Consents" ? r.evidence : `${r.category} · ${r.status}${r.due ? ` · due ${r.due}` : ""}`,
      state,
      due: r.due || null,
      source: r.category === "Consents" ? "consents" : "requirements",
      category: r.category,
    });
  }

  // ── DMH: annual health items per Individual (chart clinical renewals) ──
  for (const stack of inputs.planStacks) {
    const person = personById.get(stack.individualId);
    if (!person) continue;
    const site = siteById.get(person.siteId)!;
    for (const renewal of stack.renewals) {
      const title = RENEWAL_TITLES[renewal.kind];
      if (!title) continue;
      const state: ItemState =
        renewal.status === "overdue" ? "missing" : renewal.status === "due_soon" ? "expiring" : "met";
      push({
        id: `renewal:${renewal.id}`,
        kind: "dmh",
        siteId: site.id,
        siteName: site.name,
        individualId: person.id,
        individualName: person.name,
        title,
        detail:
          state === "missing"
            ? renewal.lastUploadedOn
              ? `Overdue since ${renewal.nextDueOn}`
              : `No record on file · due ${renewal.nextDueOn}`
            : `Current · next due ${renewal.nextDueOn}`,
        state,
        due: renewal.nextDueOn,
        source: "clinical",
        cite: RENEWAL_CITE[renewal.kind],
      });
    }
  }

  // ── Drills, safety reports, equipment logs (per site) ──
  for (const site of inputs.sites) {
    const drills = inputs.monthly.drills.filter((d) => d.siteId === site.id);
    const done = drills.filter(drillComplete);
    const trackedFrom = drills.map((d) => d.monthKey).sort()[0] ?? period;

    // DMH minimums: a fire drill and a disaster drill every quarter.
    for (const back of [0, 3, 6, 9, 12]) {
      let p = period;
      for (let i = 0; i < back; i++) p = previousPeriod(p);
      const quarter = quarterOf(p);
      if (quarter.end < `${trackedFrom}-01`) continue;
      const inQuarter = done.filter((d) => (d.date ?? "") >= quarter.start && (d.date ?? "") <= quarter.end);
      const ended = quarter.end < today;
      const label = `Q${quarter.q} ${quarter.year}`;
      for (const [kindKey, title, match] of [
        ["fire", "Fire drill", (d: EmergencyDrill) => d.drillType === "fire"],
        ["disaster", "Disaster / weather drill", (d: EmergencyDrill) => DISASTER_DRILLS.has(d.drillType)],
      ] as const) {
        const hit = inQuarter.find(match);
        if (!hit && !ended) continue; // enters the pool once due
        push({
          id: `dmh-drill:${site.id}:${quarter.year}-Q${quarter.q}:${kindKey}`,
          kind: "dmh",
          siteId: site.id,
          siteName: site.name,
          title: `${title} · ${label}`,
          detail: hit ? `Done ${hit.date}` : `None recorded in ${label}`,
          state: hit ? "met" : "missing",
          due: quarter.end,
          source: "drills",
          cite: "9 CSR 45-5.010(4)(H)27",
        });
      }
    }
    // DMH: a medical-emergency drill at least every 6 months.
    if (drills.length) {
      const sixMonthsAgo = addDays(today, -183);
      const recent = done
        .filter((d) => d.drillType === "medical_emergency" && (d.date ?? "") >= sixMonthsAgo)
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0];
      const trackedLongEnough = `${trackedFrom}-01` <= sixMonthsAgo;
      if (recent || trackedLongEnough) {
        push({
          id: `dmh-drill:${site.id}:medical`,
          kind: "dmh",
          siteId: site.id,
          siteName: site.name,
          title: "Medical emergency drill (every 6 months)",
          detail: recent ? `Done ${recent.date}` : "None recorded in the last 6 months",
          state: recent ? "met" : "missing",
          due: null,
          source: "drills",
          cite: "9 CSR 45-5.010(4)(H)35",
        });
      }
    }
    // DMH: a drill within 7 days of a move-in (move-ins in the last year).
    for (const person of people.filter((p) => p.siteId === site.id && p.enrolledOn)) {
      const moved = person.enrolledOn as string;
      if (moved < addDays(today, -365) || moved > today) continue;
      const by = addDays(moved, 7);
      const hit = done.find((d) => (d.date ?? "") >= moved && (d.date ?? "") <= by);
      if (!hit && by >= today) continue;
      push({
        id: `dmh-drill:${site.id}:move-in:${person.id}`,
        kind: "dmh",
        siteId: site.id,
        siteName: site.name,
        individualId: person.id,
        individualName: person.name,
        title: "Drill within 7 days of move-in",
        detail: hit ? `Done ${hit.date}` : `No drill between ${moved} and ${by}`,
        state: hit ? "met" : "missing",
        due: by,
        source: "drills",
        cite: "DMH OLC drill guidance (2024-10-07)",
      });
    }

    // AGENCY: the agency's monthly drill schedule (stricter than DMH's minimum).
    const drillDue = inputs.monthlyDue.drillDay;
    for (const month of monthsBack(period, 12)) {
      if (month < trackedFrom) continue;
      const year = Number(month.slice(0, 4));
      const summary = drillScheduleYearSummary(year, drills).find((s) => s.month.month === Number(month.slice(5, 7)));
      if (!summary || summary.required === 0) continue;
      const dueOn = monthDueOn(month, drillDue);
      if (!summary.allComplete && today <= dueOn) continue;
      push({
        id: `agency-drills:${site.id}:${month}`,
        kind: "agency",
        siteId: site.id,
        siteName: site.name,
        title: `Drill schedule · ${periodLabel(month)}`,
        detail: summary.allComplete
          ? `${summary.complete} of ${summary.required} scheduled drills done`
          : `${summary.required - summary.complete} of ${summary.required} scheduled drills not done · due ${dueOn}`,
        state: summary.allComplete ? "met" : "missing",
        due: dueOn,
        source: "drills",
      });
    }

    // DMH: monthly home-safety report (detectors, water temperature, extinguishers).
    for (const report of inputs.monthly.safetyReports.filter((r) => r.siteId === site.id)) {
      if (report.monthKey > period || report.monthKey < monthsBack(period, 12)[11]) continue;
      const complete = safetyComplete(report);
      const dueOn = monthDueOn(report.monthKey, inputs.monthlyDue.safetyDay);
      if (!complete && today <= dueOn) continue;
      push({
        id: `safety:${report.id}`,
        kind: "dmh",
        siteId: site.id,
        siteName: site.name,
        title: `Home safety report · ${periodLabel(report.monthKey)}`,
        detail: complete ? "All lines checked" : `Not complete · was due ${dueOn}`,
        state: complete ? "met" : "missing",
        due: dueOn,
        source: "safety",
        cite: "9 CSR 45-5.010(4)(H)24, (H)30, (H)32",
      });
    }

    // DMH: adaptive-equipment monthly logs, this month and last.
    const sitePeople = people.filter((p) => p.siteId === site.id);
    const equipDue = inputs.monthlyDue.equipmentDay;
    for (const equipment of inputs.monthly.equipment.filter((e) => e.active)) {
      const person = sitePeople.find((p) => p.id === equipment.individualId);
      if (!person) continue;
      for (const month of [period, previousPeriod(period)]) {
        const log = inputs.monthly.equipmentLogs.find((l) => l.equipmentId === equipment.id && l.monthKey === month);
        const complete = equipmentLogComplete(log);
        const dueOn = monthDueOn(month, equipDue);
        if (!complete && (today <= dueOn || (month !== period && !log))) continue;
        push({
          id: `equipment:${equipment.id}:${month}`,
          kind: "dmh",
          siteId: site.id,
          siteName: site.name,
          individualId: person.id,
          individualName: person.name,
          title: `${equipment.name} log · ${periodLabel(month)}`,
          detail: complete ? `Checked ${log?.checkedOn}` : `Not checked · was due ${dueOn}`,
          state: complete ? "met" : "missing",
          due: dueOn,
          source: "equipment",
          cite: "9 CSR 45-5.010(4)(H)42",
        });
      }
    }

    // AGENCY: monthly site review in place.
    if (inputs.siteReviewInPlace.has(site.id)) {
      const inPlace = inputs.siteReviewInPlace.get(site.id) === true;
      push({
        id: `site-review:${site.id}`,
        kind: "agency",
        siteId: site.id,
        siteName: site.name,
        title: "Monthly site review",
        detail: inPlace ? "Review in place" : "No current review on file",
        state: inPlace ? "met" : "missing",
        due: null,
        source: "site-review",
      });
    }
  }

  // ── AGENCY: weekly HM checklists (with service logs), last 8 weeks ──
  if (inputs.checklists.state === "ready") {
    const since = addDays(today, -56);
    for (const row of inputs.checklists.value) {
      const site = siteById.get(row.siteId);
      if (!site || row.weekOf > today || row.weekOf < since) continue;
      const submitted = row.status === "submitted" || row.status === "locked";
      const pastDeadline = row.dueAt
        ? Date.parse(row.dueAt) <= now.getTime()
        : today >= deadlineMondayIso(row.weekOf) && deadlinePassed(row.weekOf, now);
      const late = row.status === "overdue" || Boolean(row.late) || pastDeadline;
      if (!submitted && !late) continue;
      push({
        id: `checklist:${row.id}`,
        kind: "agency",
        siteId: site.id,
        siteName: site.name,
        title: `Weekly checklist · week of ${row.weekOf}`,
        detail: submitted
          ? `Submitted${row.serviceLogs.length ? ` · ${row.serviceLogs.length} service log entr${row.serviceLogs.length === 1 ? "y" : "ies"}` : ""}`
          : "Not submitted by its deadline",
        state: submitted ? "met" : "missing",
        due: row.dueAt ? row.dueAt.slice(0, 10) : row.weekOf,
        source: "checklists",
      });
    }
  }

  // ── QA walk-through: cadence (agency), CHECK answers (QA + their score) ──
  if (inputs.qaChecks.state === "ready") {
    const checks = inputs.qaChecks.value;
    for (const site of inputs.sites) {
      const siteChecks = checks.filter((c) => c.siteId === site.id && c.status === "completed");
      for (const month of [period, previousPeriod(period)]) {
        const hit = siteChecks.find((c) => c.period === month);
        if (!hit && month === period) continue; // this month's enters once done
        push({
          id: `qa-cadence:${site.id}:${month}`,
          kind: "agency",
          siteId: site.id,
          siteName: site.name,
          title: `QA walk-through · ${periodLabel(month)}`,
          detail: hit ? `Completed${hit.completedByName ? ` by ${hit.completedByName}` : ""}` : "Not completed",
          state: hit ? "met" : "missing",
          due: null,
          source: "qa-walkthrough",
        });
      }
      items.push(...qaCheckItems(site, people.filter((p) => p.siteId === site.id), currentQaCheck(checks, site.id, today), today, period));
    }
  }

  // ── QA AUTO lines (live from records) ──
  items.push(...qaAutoItems(inputs, people, items));
  return items;
}

/**
 * CHECK lines from the current walk-through. Each line appears in the QA
 * pool AND in the score it feeds (DMH or Agency) — two views of one
 * answer, never two answers. Without a current walk-through every line
 * reads "Not checked".
 */
function qaCheckItems(
  site: ScoreSite,
  people: ScoreIndividual[],
  check: QaSiteCheck | null,
  today: string,
  period: string,
): ScoreItem[] {
  const out: ScoreItem[] = [];
  const byKey = new Map((check?.responses ?? []).map((r) => [responseKey(r.itemId, r.individualId), r]));
  for (const def of QA_DIGITAL_ITEMS) {
    if (def.mode !== "check") continue;
    const base = QA_ITEM_BY_ID[def.itemId];
    if (!base) continue;
    const rows = base.perIndividual
      ? people.map((p) => ({ individualId: p.id as string | null, individualName: p.name as string | null }))
      : [{ individualId: null, individualName: null }];
    for (const row of rows) {
      let state: ItemState;
      let detail: string;
      if (!check) {
        state = "missing";
        detail = `Not checked — no walk-through in ${periodLabel(previousPeriod(period))} or ${periodLabel(period)}`;
      } else {
        const response = byKey.get(responseKey(def.itemId, row.individualId)) ?? {
          itemId: def.itemId,
          answer: null,
          value: null,
        };
        const verdict = checkVerdict(response, today, check.hasVehicle);
        if (verdict.verdict === "na") continue;
        state = verdict.verdict;
        detail = `${verdict.detail} · walk-through ${periodLabel(check.period)}`;
      }
      const shared = {
        siteId: site.id,
        siteName: site.name,
        individualId: row.individualId,
        individualName: row.individualName,
        title: base.text,
        detail,
        state,
        due: null,
        source: "qa-walkthrough" as const,
        cite: def.cite,
      };
      const key = `${site.id}:${responseKey(def.itemId, row.individualId)}`;
      out.push({ ...shared, id: `qa:${key}`, kind: "qa" });
      out.push({ ...shared, id: `qa-${def.feeds}:${key}`, kind: def.feeds });
    }
  }
  return out;
}

const AUTO_EXPIRING_STATES: ItemState[] = ["missing", "open", "expiring", "met"];

/** The worst state among a set of source items (missing > open > expiring > met). */
function worst(states: ItemState[]): ItemState {
  for (const s of AUTO_EXPIRING_STATES) if (states.includes(s)) return s;
  return "met";
}

function qaAutoItems(inputs: ScoreInputs, people: ScoreIndividual[], built: ScoreItem[]): ScoreItem[] {
  const out: ScoreItem[] = [];
  const { today } = inputs;
  const period = qaCheckPeriodOf(today);
  const consentReady = inputs.consent.kind === "ready";
  const check = (siteId: string) =>
    inputs.qaChecks.state === "ready" ? currentQaCheck(inputs.qaChecks.value, siteId, today) : null;

  const emit = (
    rule: QaAutoRule,
    site: ScoreSite,
    person: ScoreIndividual | null,
    state: ItemState | null,
    detail: string,
  ) => {
    if (state === null) return; // N/A — not in the pool
    const def = QA_DIGITAL_ITEMS.find((d) => d.auto === rule)!;
    out.push({
      id: `qa:${site.id}:${responseKey(def.itemId, person?.id ?? null)}`,
      kind: "qa",
      siteId: site.id,
      siteName: site.name,
      individualId: person?.id ?? null,
      individualName: person?.name ?? null,
      title: QA_ITEM_BY_ID[def.itemId]?.text ?? def.itemId,
      detail,
      state,
      due: null,
      source: "qa-record",
      cite: def.cite,
    });
  };

  const fromBuilt = (personId: string, pred: (i: ScoreItem) => boolean) =>
    built.filter((i) => i.kind === "dmh" && i.individualId === personId && pred(i));

  for (const site of inputs.sites) {
    const sitePeople = people.filter((p) => p.siteId === site.id);
    for (const person of sitePeople) {
      emit("profile_photo", site, person, person.photoUrl ? "met" : "missing", person.photoUrl ? "Photo on file" : "No profile photo on file");

      if (consentReady) {
        const consents = fromBuilt(person.id, (i) => i.source === "consents");
        const rights = consents.filter((i) => i.id.endsWith(":rights"));
        const others = consents.filter((i) => !i.id.endsWith(":rights"));
        if (others.length) {
          const bad = others.filter((i) => i.state !== "met");
          emit("guardian_consents", site, person, worst(others.map((i) => i.state)),
            bad.length ? `${bad.length} of ${others.length} consents not current: ${bad.map((i) => i.title).join(", ")}` : `All ${others.length} consents current`);
        }
        if (rights.length) {
          emit("rights_signed", site, person, worst(rights.map((i) => i.state)),
            rights[0].state === "met" ? "Rights acknowledgement current" : rights[0].detail);
        }
      }

      const acks = fromBuilt(person.id, (i) => i.category === "PCSP acknowledgments");
      emit("isp_ack_all_staff", site, person, acks.length ? worst(acks.map((i) => i.state)) : "missing",
        acks.length ? `${acks.filter((i) => i.state === "met").length} of ${acks.length} staff acknowledgments signed` : "No ISP acknowledgment sheet tracked");

      const delegations = fromBuilt(person.id, (i) => i.category === "Nursing delegations");
      emit("delegations_signed", site, person, delegations.length ? worst(delegations.map((i) => i.state)) : null,
        `${delegations.filter((i) => i.state === "met").length} of ${delegations.length} delegation sign-offs complete`);

      const renewal = (titles: string[]) => fromBuilt(person.id, (i) => i.source === "clinical" && titles.includes(i.title));
      for (const [rule, titles] of [
        ["annual_physical", ["Annual physical"]],
        ["vision_dental", ["Annual vision exam", "Annual dental exam"]],
        ["immunizations", ["Flu immunization"]],
        ["med_orders", ["Medication & equipment orders (annual)"]],
      ] as const) {
        const rows = renewal([...titles]);
        if (!rows.length) {
          emit(rule, site, person, "missing", "No record tracked on the chart");
          continue;
        }
        const state = worst(rows.map((i) => i.state));
        emit(rule, site, person, state, rows.map((i) => `${i.title}: ${i.detail}`).join(" · "));
      }
    }

    // Site-level AUTO lines.
    const siteDrills = built.filter((i) => i.siteId === site.id && i.id.startsWith("agency-drills:"));
    const recentDrills = siteDrills.filter((i) => monthsBack(period, 3).some((m) => i.id.endsWith(`:${m}`)));
    emit("drills_on_schedule", site, null, recentDrills.length ? worst(recentDrills.map((i) => i.state)) : null,
      recentDrills.length ? `${recentDrills.filter((i) => i.state === "met").length} of ${recentDrills.length} recent months complete` : "");

    const moveIns = built.filter((i) => i.siteId === site.id && i.id.includes(":move-in:"));
    emit("new_admission_drills", site, null, moveIns.length ? worst(moveIns.map((i) => i.state)) : null,
      `${moveIns.filter((i) => i.state === "met").length} of ${moveIns.length} move-ins drilled within 7 days`);

    const safety = built
      .filter((i) => i.siteId === site.id && i.source === "safety")
      .sort((a, b) => (b.due ?? "").localeCompare(a.due ?? ""))[0];
    emit("safety_report", site, null, safety ? safety.state : null, safety ? `${safety.title}: ${safety.detail}` : "");

    const equipment = built.filter((i) => i.siteId === site.id && i.source === "equipment");
    const latestMonth = equipment.map((i) => i.id.slice(i.id.lastIndexOf(":") + 1)).sort().pop();
    const latest = equipment.filter((i) => latestMonth && i.id.endsWith(`:${latestMonth}`));
    emit("equipment_log", site, null, latest.length ? worst(latest.map((i) => i.state)) : null,
      `${latest.filter((i) => i.state === "met").length} of ${latest.length} equipment logs checked`);

    if (inputs.trips.state === "ready") {
      const current = check(site.id);
      if (current && !current.hasVehicle) continue;
      const window = new Set([period, previousPeriod(period)]);
      const trips = inputs.trips.value.filter((t) => t.siteId === site.id && window.has(t.date.slice(0, 7)));
      emit("mileage_log", site, null, trips.length ? "met" : "missing",
        trips.length ? `${trips.length} trip${trips.length === 1 ? "" : "s"} logged since ${periodLabel(previousPeriod(period))}` : "No trips logged this month or last");
    }
  }
  return out;
}

// ───────────────────────────── pools ─────────────────────────────

export type ScoreLoad = "ready" | "loading" | "error";

/** Which inputs each score needs before its figure may be shown. */
export function scoreLoad(kind: ScoreKind, inputs: Pick<ScoreInputs, "consent" | "checklists" | "qaChecks" | "trips">): ScoreLoad {
  const states: string[] = [];
  const consent = inputs.consent.kind === "unknown" ? (inputs.consent.reason === "error" ? "error" : "loading") : "ready";
  states.push(inputs.qaChecks.state);
  if (kind === "dmh" || kind === "qa") states.push(consent);
  if (kind === "agency") states.push(inputs.checklists.state);
  if (kind === "qa") states.push(inputs.trips.state);
  if (states.includes("error")) return "error";
  if (states.includes("loading")) return "loading";
  return "ready";
}

export interface ScorePool {
  kind: ScoreKind;
  load: ScoreLoad;
  /** True only when every input is in: figures may be shown as the score. */
  final: boolean;
  total: number;
  met: number;
  expiring: number;
  open: number;
  missing: number;
  /** met ÷ total, 0–100; null when nothing is scored or not final. */
  score: number | null;
  scoreText: string;
  /** The arithmetic in plain words. */
  basis: string;
  /** Not-met items, missing first then open, then soonest due; expiring after. */
  attention: ScoreItem[];
  items: ScoreItem[];
}

function sortAttention(a: ScoreItem, b: ScoreItem) {
  const rank: Record<ItemState, number> = { missing: 0, open: 1, expiring: 2, met: 3 };
  return (
    rank[a.state] - rank[b.state] ||
    (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
    a.siteName.localeCompare(b.siteName) ||
    a.title.localeCompare(b.title)
  );
}

export interface ScoreFilter {
  siteIds?: readonly string[];
  individualId?: string | null;
}

/**
 * One score at one level. Pass the full item list and narrow with the
 * filter: no filter = the viewer's whole caseload combined; `siteIds` =
 * those houses; `individualId` = one Individual (their own items only).
 */
export function scoreRollup(
  kind: ScoreKind,
  items: readonly ScoreItem[],
  load: ScoreLoad,
  filter: ScoreFilter = {},
): ScorePool {
  const siteSet = filter.siteIds ? new Set(filter.siteIds) : null;
  const scoped = items.filter(
    (i) =>
      i.kind === kind &&
      (!siteSet || siteSet.has(i.siteId)) &&
      (!filter.individualId || i.individualId === filter.individualId),
  );
  const final = load === "ready";
  const counted = final ? scoped : [];
  const met = counted.filter((i) => i.state === "met").length;
  const expiring = counted.filter((i) => i.state === "expiring").length;
  const open = counted.filter((i) => i.state === "open").length;
  const missing = counted.filter((i) => i.state === "missing").length;
  const total = counted.length;
  const score = final && total ? Math.round(((met + expiring) / total) * 100) : null;
  const noun = kind === "qa" ? "QA lines" : kind === "dmh" ? "DMH items" : "agency items";
  return {
    kind,
    load,
    final,
    total,
    met,
    expiring,
    open,
    missing,
    score,
    scoreText:
      load === "loading" ? "Loading…" : load === "error" ? "Unavailable" : score === null ? "Not assessed" : `${score}%`,
    basis: !final
      ? load === "error"
        ? "Some records could not load, so this score cannot be shown. Reload to try again."
        : "Records are still loading. The score appears once every record it counts is in."
      : !total
        ? `No ${noun} are due in this scope yet.`
        : `${met + expiring} of ${total} ${noun} in place (${score}%).${
            expiring ? ` ${expiring} due again soon.` : ""
          }${open ? ` ${open} due or awaiting review count as not yet in place.` : ""}${
            missing ? ` ${missing} missing or overdue.` : ""
          }`,
    attention: counted.filter((i) => i.state !== "met").sort(sortAttention),
    items: scoped,
  };
}

/** Segments for the shared donut (ReadinessDonut grammar). */
export function poolSegments(pool: ScorePool) {
  return [
    { key: "current" as const, label: "In place", count: pool.met + pool.expiring, color: "#4d6b42" },
    { key: "dueSoon" as const, label: "Due / in review", count: pool.open, color: "#c49c60" },
    { key: "missingOrExpired" as const, label: "Missing or overdue", count: pool.missing, color: "#b56a4e" },
  ];
}

/** Per-house pools for every site, so a roll-up's houses sum to its totals. */
export function scoreBySite(
  kind: ScoreKind,
  items: readonly ScoreItem[],
  load: ScoreLoad,
  sites: readonly ScoreSite[],
): { site: ScoreSite; pool: ScorePool }[] {
  return sites.map((site) => ({ site, pool: scoreRollup(kind, items, load, { siteIds: [site.id] }) }));
}
