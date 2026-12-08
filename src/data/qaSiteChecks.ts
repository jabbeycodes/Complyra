/**
 * qaSiteChecks.ts — the periodic QA WALK-THROUGH for a program site
 * (founder spec, 2026-12-07): the Quality Assurance items ComplyRer cannot
 * compute from its records (home clean, posters posted, flashlight and
 * CPR shields present, first-aid kit in date, water temperature reading,
 * vehicle kit…) answered Yes / No / N/A in-app during a walk-through,
 * dated and attributed, once per period (monthly by default).
 *
 * This is the house's own recurring self-check. It is deliberately
 * separate from the formal quarterly QA audit (data/qaAudit.ts), which is
 * an independent auditor's review with locked system items and disputes;
 * both use the same item ids (QA_ITEMS), so their answers read the same.
 *
 * One record per site per period ("YYYY-MM"). A record is a draft until
 * completed; only a COMPLETED walk-through counts in the scores, and only
 * while it is current (this period or the one before — see
 * currentQaCheck). The same item list and validation run on the local
 * and hosted backends.
 */
import { QA_ITEM_BY_ID } from "./qaAudit";
import {
  QA_CHECK_ITEM_IDS,
  QA_DIGITAL_BY_ID,
  isVehicleItem,
  type QaReading,
} from "../features/scores/qaCatalog";

export type QaCheckAnswer = "yes" | "no" | "na";

export interface QaCheckResponse {
  itemId: string;
  /** Per-Individual items carry the Individual; site items carry null. */
  individualId: string | null;
  answer: QaCheckAnswer | null;
  /** The reading the item captures (°F, or an ISO date), as entered. */
  value: string | null;
  note: string;
}

export type QaCheckStatus = "draft" | "completed";

export interface QaSiteCheck {
  id: string;
  agencyId: string;
  siteId: string;
  /** Period key, "YYYY-MM" (monthly cadence). */
  period: string;
  status: QaCheckStatus;
  /** False when the home has no vehicle: every vehicle item is N/A. */
  hasVehicle: boolean;
  responses: QaCheckResponse[];
  startedBy: string;
  startedByName: string;
  completedBy: string | null;
  completedByName: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Default cadence: one walk-through per site per calendar month. */
export const QA_CHECK_CADENCE = "monthly" as const;

export function qaCheckPeriodOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function previousPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Roles that complete walk-throughs (same people who run the house / its QA). */
export const QA_CHECK_ROLES = new Set([
  "administrator",
  "program_manager",
  "degreed_professional_manager",
  "house_manager",
  "auditor",
]);

export function canCompleteQaCheck(roleKey: string | null | undefined): boolean {
  return Boolean(roleKey && QA_CHECK_ROLES.has(roleKey));
}

/** The question rows a walk-through asks for a site with these Individuals. */
export function qaCheckRows(
  individuals: { id: string; name: string }[],
): { itemId: string; individualId: string | null; individualName: string | null }[] {
  const rows: { itemId: string; individualId: string | null; individualName: string | null }[] = [];
  for (const itemId of QA_CHECK_ITEM_IDS) {
    if (QA_ITEM_BY_ID[itemId]?.perIndividual) {
      for (const person of individuals) rows.push({ itemId, individualId: person.id, individualName: person.name });
    } else {
      rows.push({ itemId, individualId: null, individualName: null });
    }
  }
  return rows;
}

export function responseKey(itemId: string, individualId: string | null): string {
  return individualId ? `${itemId}::${individualId}` : itemId;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type CheckVerdict = "met" | "expiring" | "missing" | "na";

/**
 * The verdict for one answered row, applying the item's reading rule.
 * A reading can fail an item answered "yes" (water over 120 °F, an
 * expired kit, an inspection over a year old) — the number decides.
 */
export function checkVerdict(
  response: Pick<QaCheckResponse, "itemId" | "answer" | "value">,
  today: string,
  hasVehicle = true,
): { verdict: CheckVerdict; detail: string } {
  if (isVehicleItem(response.itemId) && !hasVehicle) return { verdict: "na", detail: "No vehicle at this home" };
  if (response.answer === "na") return { verdict: "na", detail: "Not applicable" };
  if (response.answer === null) return { verdict: "missing", detail: "Not answered" };
  const reading = QA_DIGITAL_BY_ID[response.itemId]?.reading;
  const value = (response.value ?? "").trim();
  if (response.answer === "yes" && reading) {
    const judged = judgeReading(reading, value, today);
    if (judged) return judged;
  }
  return response.answer === "yes"
    ? { verdict: "met", detail: value ? `Yes · ${value}` : "Yes" }
    : { verdict: "missing", detail: value ? `No · ${value}` : "No" };
}

function judgeReading(
  reading: QaReading,
  value: string,
  today: string,
): { verdict: CheckVerdict; detail: string } | null {
  if (!value) return null;
  if (reading.kind === "temperatureF") {
    const temp = Number(value);
    if (!Number.isFinite(temp)) return null;
    return temp > reading.maxF
      ? { verdict: "missing", detail: `${temp}°F — over the ${reading.maxF}°F limit` }
      : { verdict: "met", detail: `${temp}°F` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (reading.kind === "expiresOn") {
    if (value < today) return { verdict: "missing", detail: `Expired ${value}` };
    if (value <= addDays(today, 30)) return { verdict: "expiring", detail: `Expires ${value}` };
    return { verdict: "met", detail: `Expires ${value}` };
  }
  return value < addDays(today, -reading.maxAgeDays)
    ? { verdict: "missing", detail: `Last done ${value} — over ${reading.maxAgeDays} days ago` }
    : { verdict: "met", detail: `Last done ${value}` };
}

/**
 * Validate a walk-through before it is COMPLETED: every asked row has an
 * answer, and readings the item needs are present and well-formed.
 * Returns the problems in plain words (empty = ready to complete).
 */
export function qaCheckCompletionProblems(
  check: Pick<QaSiteCheck, "responses" | "hasVehicle">,
  individuals: { id: string; name: string }[],
): string[] {
  const problems: string[] = [];
  const byKey = new Map(check.responses.map((r) => [responseKey(r.itemId, r.individualId), r]));
  let unanswered = 0;
  for (const row of qaCheckRows(individuals)) {
    if (isVehicleItem(row.itemId) && !check.hasVehicle) continue;
    const response = byKey.get(responseKey(row.itemId, row.individualId));
    if (!response || response.answer === null) {
      unanswered += 1;
      continue;
    }
    const reading = QA_DIGITAL_BY_ID[row.itemId]?.reading;
    if (reading && response.answer === "yes") {
      const value = (response.value ?? "").trim();
      const ok =
        reading.kind === "temperatureF"
          ? value !== "" && Number.isFinite(Number(value))
          : /^\d{4}-\d{2}-\d{2}$/.test(value);
      if (!ok) problems.push(`${QA_ITEM_BY_ID[row.itemId]?.text ?? row.itemId}: enter ${reading.label.toLowerCase()}.`);
    }
  }
  if (unanswered) problems.unshift(`${unanswered} item${unanswered === 1 ? "" : "s"} still need${unanswered === 1 ? "s" : ""} an answer.`);
  return problems;
}

/** Normalize responses from a client: known CHECK items only, trimmed. */
export function sanitizeQaResponses(responses: QaCheckResponse[]): QaCheckResponse[] {
  const seen = new Set<string>();
  const out: QaCheckResponse[] = [];
  for (const r of responses) {
    const def = QA_DIGITAL_BY_ID[r.itemId];
    if (!def || def.mode !== "check") continue;
    const key = responseKey(r.itemId, r.individualId ?? null);
    if (seen.has(key)) continue;
    seen.add(key);
    const answer = r.answer === "yes" || r.answer === "no" || r.answer === "na" ? r.answer : null;
    out.push({
      itemId: r.itemId,
      individualId: r.individualId ?? null,
      answer,
      value: r.value == null ? null : String(r.value).trim().slice(0, 40) || null,
      note: String(r.note ?? "").trim().slice(0, 500),
    });
  }
  return out;
}

/**
 * The walk-through that counts today for a site: the latest COMPLETED
 * one in the current period or the period before (a monthly cadence
 * keeps last month's answers standing until this month's is done).
 * Null when none is current — every CHECK item then reads "Not checked".
 */
export function currentQaCheck(
  checks: readonly QaSiteCheck[],
  siteId: string,
  today: string,
): QaSiteCheck | null {
  const period = qaCheckPeriodOf(today);
  const window = new Set([period, previousPeriod(period)]);
  return (
    checks
      .filter((c) => c.siteId === siteId && c.status === "completed" && window.has(c.period))
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))[0] ?? null
  );
}
