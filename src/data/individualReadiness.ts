/**
 * individualReadiness.ts — THE readiness score for one Individual's chart.
 *
 * D63 (founder decision 2026-12-17, closes T18):
 *   - ONE fixed required set for every Individual (below). An item that has
 *     no record at all is MISSING — absence never shrinks the denominator.
 *   - Score = completed required items ÷ all required items, shown as
 *     "x of y" with the missing items named beside it.
 *   - An empty chart reads 0%, never 100%.
 *   - N/A only with a recorded reason. An N/A item is listed as excluded
 *     WITH its reason; it is never silently dropped. An N/A without a
 *     reason does not exist: it is refused on save and ignored on read.
 *   - Never 100% while any required item is missing or overdue (the
 *     percentage is floored, so 199 of 200 reads 99%, not 100%).
 *   - Unweighted in v1: every item counts once.
 *   - D55 stands: training hours are not an item, never gate, and never
 *     appear in the missing list.
 *
 * The defect this replaces: the Individuals roster scored a per-person
 * pool of whatever register/consent rows happened to exist and read an
 * empty pool as 100% — so an essentially empty chart (0 of 9 consents, no
 * care plan, rights unsigned, orders overdue) read 100% while a
 * near-identical chart read 33%.
 *
 * Every surface that shows Individual readiness (chart, Individuals
 * roster, dashboards, reports) calls `computeIndividualReadiness` /
 * `individualReadinessFrom` — there is no per-surface formula.
 *
 * Honest load: when a source the set needs is not in hand (still loading,
 * failed, or outside the viewer's access) the result is `unknown` and
 * carries no figure; a partial number is never shown as the score.
 */

import type { ConsentStatus, ConsentType } from "./consents";
import { consentOnFile, isConsentInForce, type ConsentRegister } from "./consents";
import type { ClinicalRenewalKind, ClinicalRenewalView } from "./planStack";
import { rightsPacketStatusFor, type RightsPacket, type RightsPacketStatus } from "./rightsPackets";
import { normalizeReadinessExclusions, type ReadinessExclusion } from "./readinessExclusions";

export {
  EXCLUSION_REASON_MIN,
  normalizeReadinessExclusions,
  validateReadinessExclusion,
  withReadinessExclusion,
  withoutReadinessExclusion,
  type ReadinessExclusion,
} from "./readinessExclusions";

/* ------------------------------------------------------------------ */
/* The fixed required set                                              */
/* ------------------------------------------------------------------ */

export type ReadinessGroup = "plan" | "rights" | "consents" | "health";

/** The chart-record items every Individual must have (besides consents). */
export const READINESS_CORE_ITEMS: ReadonlyArray<{ key: string; label: string; group: ReadinessGroup }> = [
  { key: "care-plan", label: "Care plan (PCSP)", group: "plan" },
  { key: "rights-packet", label: "Rights packet signed", group: "rights" },
];

/** Annual health items, in display order, keyed by clinical renewal kind. */
export const READINESS_HEALTH_ITEMS: ReadonlyArray<{ kind: ClinicalRenewalKind; label: string }> = [
  { kind: "annual_physical", label: "Annual physical" },
  { kind: "dental", label: "Annual dental exam" },
  { kind: "vision", label: "Annual vision exam" },
  { kind: "flu_shot", label: "Flu immunization" },
  { kind: "physician_orders", label: "Medication & equipment orders (annual)" },
];

export const consentItemKey = (typeId: string) => `consent:${typeId}`;
export const healthItemKey = (kind: ClinicalRenewalKind) => `health:${kind}`;

/* ------------------------------------------------------------------ */
/* Inputs and result                                                   */
/* ------------------------------------------------------------------ */

/**
 * The facts for one Individual. `null` for a source means "not in hand"
 * (loading, failed, or outside the viewer's access) — the result is then
 * unknown. An EMPTY loaded source is a real answer: everything missing.
 */
export interface IndividualReadinessFacts {
  /** Required consent types (agency configuration — the same for everyone) and their status for this Individual. */
  consents: { types: readonly Pick<ConsentType, "id" | "label" | "required">[]; statusOf: (typeId: string) => ConsentStatus } | null;
  rights: RightsPacketStatus | null;
  /** The current care plan (PCSP) on the chart, or false when none. */
  carePlan: { title: string } | false | null;
  renewals: readonly Pick<ClinicalRenewalView, "kind" | "status" | "nextDueOn" | "lastUploadedOn">[] | null;
  exclusions: readonly ReadinessExclusion[];
}

export type ReadinessItemState = "complete" | "missing" | "overdue" | "excluded";

export interface ReadinessItem {
  key: string;
  label: string;
  group: ReadinessGroup;
  state: ReadinessItemState;
  /** Plain words: "Expired", "No record on file", "Overdue since 2026-10-01". */
  detail: string;
  /** Set when state is "excluded". */
  exclusion?: ReadinessExclusion;
}

export interface IndividualReadiness {
  /** "ready": the figures are the score. "unknown": a source is not in hand — show no figure. */
  status: "ready" | "unknown";
  /** Completed required items (numerator). */
  completed: number;
  /** All required items still counted (denominator; N/A-with-reason excluded). */
  required: number;
  /** 0–100, floored; null when unknown. Never 100 while anything is missing or overdue. */
  percent: number | null;
  /** Every item of the required set, in display order (excluded included). */
  items: ReadinessItem[];
  /** Missing and overdue items, overdue first — the named missing list. */
  missing: ReadinessItem[];
  /** N/A items with their reasons. */
  excluded: ReadinessItem[];
  /** "3 of 16" — or "—" when unknown. */
  countText: string;
  /** The full sentence for screen readers and tooltips. */
  summary: string;
}

/* ------------------------------------------------------------------ */
/* The computation                                                     */
/* ------------------------------------------------------------------ */

function consentState(status: ConsentStatus): { state: ReadinessItemState; detail: string } {
  if (isConsentInForce(status)) return { state: "complete", detail: status === "Declined" ? "Answered: declined" : status };
  if (status === "Expired" || status === "Revoked") return { state: "overdue", detail: status };
  if (status === "Missing") return { state: "missing", detail: "No consent on file" };
  return { state: "missing", detail: `${status} — not yet in force` };
}

function rightsState(rights: RightsPacketStatus): { state: ReadinessItemState; detail: string } {
  switch (rights.kind) {
    case "signed_current":
    case "signed_renewal_due":
      return { state: "complete", detail: rights.text };
    case "signed_overdue":
      return { state: "overdue", detail: rights.text };
    default:
      return { state: "missing", detail: "Not yet signed" };
  }
}

function healthState(
  renewal: IndividualReadinessFacts["renewals"] extends readonly (infer R)[] | null ? R | undefined : never,
): { state: ReadinessItemState; detail: string } {
  if (!renewal) return { state: "missing", detail: "No record on file" };
  if (renewal.status === "overdue") {
    return {
      state: "overdue",
      detail: renewal.lastUploadedOn ? `Overdue since ${renewal.nextDueOn}` : `No record on file · overdue since ${renewal.nextDueOn}`,
    };
  }
  // A renewal row with nothing ever uploaded is not a completed item.
  if (!renewal.lastUploadedOn) return { state: "missing", detail: `No record on file · due ${renewal.nextDueOn}` };
  return { state: "complete", detail: `Current · next due ${renewal.nextDueOn}` };
}

const STATE_RANK: Record<ReadinessItemState, number> = { overdue: 0, missing: 1, excluded: 2, complete: 3 };

/** THE readiness computation. Pure; every surface calls this. */
export function computeIndividualReadiness(facts: IndividualReadinessFacts): IndividualReadiness {
  if (!facts.consents || !facts.rights || facts.rights.kind === "unknown" || facts.carePlan === null || !facts.renewals) {
    return {
      status: "unknown",
      completed: 0,
      required: 0,
      percent: null,
      items: [],
      missing: [],
      excluded: [],
      countText: "—",
      summary: "Readiness is not available until every chart record it counts has loaded.",
    };
  }
  const exclusionByKey = new Map(
    normalizeReadinessExclusions(facts.exclusions).map((row) => [row.itemKey, row] as const),
  );

  const raw: Omit<ReadinessItem, "exclusion">[] = [];
  raw.push({
    key: "care-plan",
    label: READINESS_CORE_ITEMS[0].label,
    group: "plan",
    ...(facts.carePlan ? { state: "complete" as const, detail: facts.carePlan.title } : { state: "missing" as const, detail: "No care plan on the chart" }),
  });
  raw.push({ key: "rights-packet", label: READINESS_CORE_ITEMS[1].label, group: "rights", ...rightsState(facts.rights) });
  for (const type of facts.consents.types) {
    if (!type.required) continue;
    raw.push({ key: consentItemKey(type.id), label: type.label, group: "consents", ...consentState(facts.consents.statusOf(type.id)) });
  }
  for (const def of READINESS_HEALTH_ITEMS) {
    const renewal = facts.renewals.find((row) => row.kind === def.kind);
    raw.push({ key: healthItemKey(def.kind), label: def.label, group: "health", ...healthState(renewal) });
  }

  const items: ReadinessItem[] = raw.map((item) => {
    const exclusion = exclusionByKey.get(item.key);
    return exclusion
      ? { ...item, state: "excluded" as const, detail: `Not applicable — ${exclusion.reason}`, exclusion }
      : item;
  });

  const counted = items.filter((item) => item.state !== "excluded");
  const completed = counted.filter((item) => item.state === "complete").length;
  const required = counted.length;
  const missing = counted
    .filter((item) => item.state === "missing" || item.state === "overdue")
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
  const excluded = items.filter((item) => item.state === "excluded");
  // Floored, so the figure can only reach 100 when nothing is missing or
  // overdue; nothing counted (an empty or all-N/A set) is 0, never 100.
  const percent = required === 0 ? 0 : Math.floor((100 * completed) / required);
  if (required === 0) {
    // Every required item is N/A. This is not a clean pass: no figure, no
    // "Complete" — the chart reads "nothing counted" with every reason listed.
    return {
      status: "ready",
      completed,
      required,
      percent,
      items,
      missing,
      excluded,
      countText: "None counted",
      summary:
        `No required chart items counted: all ${excluded.length} are marked not applicable. ` +
        `Not applicable: ${excluded.map((item) => `${item.label} (${item.exclusion!.reason})`).join(", ")}.`,
    };
  }
  const countText = `${completed} of ${required}`;
  const summary =
    `${countText} required chart items complete (${percent}%).` +
    (missing.length ? ` Missing: ${missing.map((item) => item.label).join(", ")}.` : "") +
    (excluded.length ? ` Not applicable: ${excluded.map((item) => `${item.label} (${item.exclusion!.reason})`).join(", ")}.` : "");
  return { status: "ready", completed, required, percent, items, missing, excluded, countText, summary };
}

/* ------------------------------------------------------------------ */
/* Adapter from the loaded records                                     */
/* ------------------------------------------------------------------ */

/**
 * Build the facts from the records the app loads. Pass `null` for any
 * source that is not in hand for this viewer (still loading, failed, or
 * outside their access) — never an empty stand-in.
 */
export function individualReadinessFrom(input: {
  individualId: string;
  register: ConsentRegister | null;
  /** The agency's rights packets (all Individuals), or null when not in hand. */
  rightsPackets: readonly RightsPacket[] | null;
  /** The Individual's plan stack, or null when not in hand. */
  planStack: { carePlan: { title: string } | null; renewals: IndividualReadinessFacts["renewals"] } | null;
  exclusions: readonly ReadinessExclusion[] | null | undefined;
  today?: string;
}): IndividualReadiness {
  const { individualId, register, rightsPackets, planStack, today } = input;
  return computeIndividualReadiness({
    consents: register
      ? {
          types: register.types,
          statusOf: (typeId) => consentOnFile(register, individualId, typeId, today).status,
        }
      : null,
    rights: rightsPackets
      ? rightsPacketStatusFor(
          rightsPackets.filter((packet) => packet.individualId === individualId),
          today,
        )
      : null,
    carePlan: planStack ? (planStack.carePlan ? { title: planStack.carePlan.title } : false) : null,
    renewals: planStack ? planStack.renewals ?? [] : null,
    exclusions: input.exclusions ?? [],
  });
}

/** Short status label + icon for the readiness figure (never colour alone). */
export function readinessTone(result: IndividualReadiness): {
  icon: string;
  label: string;
  tone: "ok" | "warn" | "bad" | "unknown" | "excluded";
} {
  if (result.status === "unknown") return { icon: "…", label: "Not available yet", tone: "unknown" };
  // All N/A is checked before "Complete": an empty count is never a pass.
  if (isAllExcluded(result)) return { icon: "!", label: "Nothing counted — all items not applicable", tone: "excluded" };
  if (result.missing.length === 0) return { icon: "✓", label: "Complete", tone: "ok" };
  if (result.missing.some((item) => item.state === "overdue")) return { icon: "✕", label: "Items overdue", tone: "bad" };
  return { icon: "!", label: "Items missing", tone: "warn" };
}

/** True when every required item is N/A — nothing is counted, so there is no score to show. */
export function isAllExcluded(result: IndividualReadiness): boolean {
  return result.status === "ready" && result.required === 0;
}

/** Every item key an exclusion may name: the fixed items plus the agency's required consent types. */
export function readinessItemKeys(requiredConsentTypeIds: readonly string[]): Set<string> {
  return new Set([
    ...READINESS_CORE_ITEMS.map((item) => item.key),
    ...READINESS_HEALTH_ITEMS.map((item) => healthItemKey(item.kind)),
    ...requiredConsentTypeIds.map(consentItemKey),
  ]);
}

/**
 * Refuse an exclusion for a key outside the required set — it would be
 * stored but never listed, against "never silently dropped". With
 * `requiredConsentTypeIds` null (the hosted client, which does not hold the
 * register here) any non-empty consent key passes the shape check and the
 * database trigger (private.readiness_item_keys) checks it exactly.
 */
export function assertReadinessItemKey(itemKey: string, requiredConsentTypeIds: readonly string[] | null) {
  const key = itemKey.trim();
  const known =
    requiredConsentTypeIds === null
      ? readinessItemKeys([]).has(key) || /^consent:\S+$/.test(key)
      : readinessItemKeys(requiredConsentTypeIds).has(key);
  if (!known) throw new Error("That is not a required readiness item.");
}

/** The display label for an item key (the Activity log sentence). */
export function readinessItemLabel(
  itemKey: string,
  consentTypes: readonly Pick<ConsentType, "id" | "label">[],
): string {
  const core = READINESS_CORE_ITEMS.find((item) => item.key === itemKey);
  if (core) return core.label;
  const health = READINESS_HEALTH_ITEMS.find((item) => healthItemKey(item.kind) === itemKey);
  if (health) return health.label;
  const consent = consentTypes.find((type) => consentItemKey(type.id) === itemKey);
  return consent?.label ?? itemKey;
}
