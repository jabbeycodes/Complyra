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
 *   - An annual item whose due date has not come, with nothing filed yet, is
 *     NOT DUE (clean retest 2026-12-30): listed on its own with its date,
 *     never called missing and never counted as done. It joins the count
 *     when the date passes. No due date at all still means missing.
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
import type { IndividualProfile } from "./planStack";
import { isPhysicianContact } from "./admission";
import { centralTodayIso } from "./menuRecords";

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

export type ReadinessGroup = "plan" | "rights" | "consents" | "health" | "setup";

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

/**
 * Admission upgrade (2026-12-19): the setup essentials an admitted
 * Individual's chart must hold, counted in the same one fixed set.
 * Personal-funds setup is not an item yet (its ledger is not loaded with
 * the chart records the score reads; scoped as a follow-up).
 */
export const READINESS_SETUP_ITEMS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "setup:diagnosis", label: "Diagnoses recorded" },
  { key: "setup:allergies", label: "Allergies recorded (or none known)" },
  { key: "setup:contacts", label: "Guardian or emergency contact" },
  { key: "setup:physician", label: "Physician on file" },
  { key: "setup:staff", label: "Staff assigned with a training sheet" },
];

/**
 * The consent type that the rights packet already answers. Rights are
 * counted ONCE (as the rights-packet item, complete when the packet is
 * signed or the rights acknowledgement consent is in force) — never as a
 * second consent row.
 */
export const RIGHTS_CONSENT_TYPE_ID = "rights";

export const consentItemKey = (typeId: string) => `consent:${typeId}`;
export const healthItemKey = (kind: ClinicalRenewalKind) => `health:${kind}`;

/** Who owns each item and where it is done (the admission command center). */
export const READINESS_OWNERS: Record<ReadinessGroup, string> = {
  plan: "Program manager",
  rights: "Program manager",
  consents: "Program manager",
  health: "Nurse",
  setup: "Program manager",
};

const SETUP_OWNERS: Record<string, string> = {
  "setup:diagnosis": "Nurse",
  "setup:allergies": "Nurse",
  "setup:contacts": "Program manager",
  "setup:physician": "Nurse",
  "setup:staff": "Program manager",
};

/** The chart section (element id) where an item is completed. */
export function readinessItemAnchor(key: string, group: ReadinessGroup): string {
  // T665: the PCSP, not the nursing care plans (a different record).
  if (key === "care-plan") return "chart-pcsp";
  if (key === "setup:diagnosis") return "chart-diagnoses";
  if (key === "setup:contacts") return "chart-contacts";
  if (key === "setup:physician") return "chart-providers";
  if (key === "setup:allergies") return "chart-appointments";
  if (key === "setup:staff") return "chart-staff";
  if (group === "health") return "chart-annuals";
  return "chart-consents";
}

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
  carePlan: { title: string; expiresOn?: string | null } | false | null;
  /** T665: no current plan, but a filed PCSP is waiting for approval. */
  carePlanWaiting?: boolean;
  renewals: readonly Pick<ClinicalRenewalView, "kind" | "status" | "nextDueOn" | "lastUploadedOn">[] | null;
  exclusions: readonly ReadinessExclusion[];
  /**
   * Admission setup essentials, read from the profile and plan stack.
   * Omitted only by older pure callers (no setup items are counted then);
   * individualReadinessFrom always supplies them, and `null` means the
   * source is not in hand (unknown).
   */
  setup?: ReadinessSetupFacts | null;
  /** The admission date (profile.enrolledOn): the due date of items with no date of their own. */
  admittedOn?: string;
  /** The Central date (defaults to today). */
  today?: string;
}

export interface ReadinessSetupFacts {
  diagnosis: boolean;
  /** "listed": allergies on file; "none": reviewed, none known; "missing": never recorded. */
  allergies: "listed" | "none" | "missing";
  contacts: number;
  physician: boolean;
  /** Staff assigned to the home who have an in-home training sheet. */
  staffWithTraining: number;
  /** Everyone who works at the home now; absent when that list is not in hand. */
  staffAtHouse?: number;
}

export type ReadinessItemState = "complete" | "missing" | "overdue" | "not_due" | "excluded";

export interface ReadinessItem {
  key: string;
  label: string;
  group: ReadinessGroup;
  state: ReadinessItemState;
  /** Plain words: "Expired", "No record on file", "Overdue since 2026-10-01". */
  detail: string;
  /** Set when state is "excluded". */
  exclusion?: ReadinessExclusion;
  /** Who completes it (role words). */
  owner: string;
  /** When it is due (ISO date), when known. */
  dueOn: string;
  /** The chart section where it is done (element id for the deep link). */
  anchor: string;
}

export interface IndividualReadiness {
  /** "ready": the figures are the score. "unknown": a source is not in hand — show no figure. */
  status: "ready" | "unknown";
  /** Completed required items (numerator). */
  completed: number;
  /** All required items counted now (denominator; N/A-with-reason and not-due-yet left out). */
  required: number;
  /** 0–100, floored; null when unknown. Never 100 while anything is missing or overdue. */
  percent: number | null;
  /** Every item of the required set, in display order (excluded included). */
  items: ReadinessItem[];
  /** Missing and overdue items, overdue first — the named missing list. */
  missing: ReadinessItem[];
  /** Items with nothing on file whose due date has not come, soonest first. */
  notDue: ReadinessItem[];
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
  // Nothing ever uploaded is not a completed item, but before its due date
  // it is not missing either.
  if (!renewal.lastUploadedOn) {
    return { state: "not_due", detail: renewal.status === "due_soon" ? "Due soon, nothing on file yet" : "Nothing on file yet" };
  }
  return { state: "complete", detail: `Current · next due ${renewal.nextDueOn}` };
}

function carePlanState(
  facts: Pick<IndividualReadinessFacts, "carePlan" | "carePlanWaiting" | "today">,
): { state: ReadinessItemState; detail: string } {
  if (!facts.carePlan) {
    return { state: "missing", detail: facts.carePlanWaiting ? "PCSP filed, waiting for approval" : "No PCSP on the chart" };
  }
  const { title, expiresOn } = facts.carePlan;
  // The plan's last day still counts; the day after, it has ended.
  if (expiresOn && expiresOn.slice(0, 10) < (facts.today ?? centralTodayIso())) {
    return { state: "overdue", detail: `The PCSP ended ${expiresOn.slice(0, 10)}` };
  }
  return { state: "complete", detail: title };
}

/** T774: a home with staff never reads as a home with none. */
function noTrainingSheetText(staffAtHouse: number | undefined): string {
  if (staffAtHouse === undefined) return "No staff assigned to this home with a training sheet";
  if (staffAtHouse === 0) return "No staff assigned to this home yet";
  if (staffAtHouse === 1) return "The 1 staff member at this home has no training sheet for this person yet";
  return `None of the ${staffAtHouse} staff at this home has a training sheet for this person yet`;
}

const STATE_RANK: Record<ReadinessItemState, number> = { overdue: 0, missing: 1, not_due: 2, excluded: 3, complete: 4 };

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
      notDue: [],
      excluded: [],
      countText: "—",
      summary: "Readiness is not available until every chart record it counts has loaded.",
    };
  }
  const exclusionByKey = new Map(
    normalizeReadinessExclusions(facts.exclusions).map((row) => [row.itemKey, row] as const),
  );

  if (facts.setup === null) {
    return {
      status: "unknown",
      completed: 0,
      required: 0,
      percent: null,
      items: [],
      missing: [],
      notDue: [],
      excluded: [],
      countText: "—",
      summary: "Readiness is not available until every chart record it counts has loaded.",
    };
  }
  type RawItem = Pick<ReadinessItem, "key" | "label" | "group" | "state" | "detail"> & { dueOn?: string };
  const raw: RawItem[] = [];
  raw.push({
    key: "care-plan",
    label: READINESS_CORE_ITEMS[0].label,
    group: "plan",
    ...carePlanState(facts),
  });
  // Rights count once: the packet item, also complete when the rights
  // acknowledgement consent is in force.
  const rightsConsentType = facts.consents.types.find((type) => type.id === RIGHTS_CONSENT_TYPE_ID && type.required);
  const rightsItem = rightsState(facts.rights);
  // An overdue packet stays overdue (the packet is the more specific
  // record); the consent stands in only when no packet was ever signed.
  if (rightsItem.state === "missing" && rightsConsentType) {
    const consent = consentState(facts.consents.statusOf(rightsConsentType.id));
    if (consent.state === "complete") {
      rightsItem.state = "complete";
      rightsItem.detail = `${rightsConsentType.label}: ${consent.detail}`;
    }
  }
  raw.push({ key: "rights-packet", label: READINESS_CORE_ITEMS[1].label, group: "rights", ...rightsItem });
  for (const type of facts.consents.types) {
    if (!type.required || type.id === RIGHTS_CONSENT_TYPE_ID) continue;
    raw.push({ key: consentItemKey(type.id), label: type.label, group: "consents", ...consentState(facts.consents.statusOf(type.id)) });
  }
  for (const def of READINESS_HEALTH_ITEMS) {
    const renewal = facts.renewals.find((row) => row.kind === def.kind);
    raw.push({ key: healthItemKey(def.kind), label: def.label, group: "health", ...healthState(renewal), dueOn: renewal?.nextDueOn ?? "" });
  }
  if (facts.setup) {
    const setup = facts.setup;
    const states: Record<string, { state: ReadinessItemState; detail: string }> = {
      "setup:diagnosis": setup.diagnosis
        ? { state: "complete", detail: "On the Overview" }
        : { state: "missing", detail: "No diagnosis on file" },
      "setup:allergies":
        setup.allergies === "listed"
          ? { state: "complete", detail: "Allergies on file" }
          : setup.allergies === "none"
            ? { state: "complete", detail: "Reviewed: no known allergies" }
            : { state: "missing", detail: "Allergies never recorded" },
      "setup:contacts": setup.contacts > 0
        ? { state: "complete", detail: `${setup.contacts} personal contact${setup.contacts === 1 ? "" : "s"} on file` }
        : { state: "missing", detail: "No guardian or emergency contact on file" },
      "setup:physician": setup.physician
        ? { state: "complete", detail: "Physician listed under Providers" }
        : { state: "missing", detail: "No physician listed under Providers" },
      "setup:staff": setup.staffWithTraining > 0
        ? { state: "complete", detail: `${setup.staffWithTraining} staff with a training sheet` }
        : { state: "missing", detail: noTrainingSheetText(setup.staffAtHouse) },
    };
    for (const def of READINESS_SETUP_ITEMS) {
      raw.push({ key: def.key, label: def.label, group: "setup", ...states[def.key] });
    }
  }

  const items: ReadinessItem[] = raw.map((rawItem) => {
    const item: ReadinessItem = {
      ...rawItem,
      owner: SETUP_OWNERS[rawItem.key] ?? READINESS_OWNERS[rawItem.group],
      dueOn: rawItem.dueOn || facts.admittedOn || "",
      anchor: readinessItemAnchor(rawItem.key, rawItem.group),
    };
    const exclusion = exclusionByKey.get(item.key);
    return exclusion
      ? { ...item, state: "excluded" as const, detail: `Not applicable — ${exclusion.reason}`, exclusion }
      : item;
  });

  const counted = items.filter((item) => item.state !== "excluded" && item.state !== "not_due");
  const completed = counted.filter((item) => item.state === "complete").length;
  const required = counted.length;
  const missing = counted
    .filter((item) => item.state === "missing" || item.state === "overdue")
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
  const notDue = items.filter((item) => item.state === "not_due").sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const notDueText = notDue.length ? ` Not due yet: ${notDue.map((item) => item.label).join(", ")}.` : "";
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
      notDue,
      excluded,
      countText: "None counted",
      summary:
        `No required chart items counted: ${notDue.length ? "" : "all "}${excluded.length} are marked not applicable. ` +
        `Not applicable: ${excluded.map((item) => `${item.label} (${item.exclusion!.reason})`).join(", ")}.${notDueText}`,
    };
  }
  const countText = `${completed} of ${required}`;
  const named = (state: ReadinessItemState) => missing.filter((item) => item.state === state).map((item) => item.label).join(", ");
  const summary =
    `${countText} required chart items complete (${percent}%).` +
    (named("overdue") ? ` Overdue: ${named("overdue")}.` : "") +
    (named("missing") ? ` Missing: ${named("missing")}.` : "") +
    notDueText +
    (excluded.length ? ` Not applicable: ${excluded.map((item) => `${item.label} (${item.exclusion!.reason})`).join(", ")}.` : "");
  return { status: "ready", completed, required, percent, items, missing, notDue, excluded, countText, summary };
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
  planStack: { carePlan: { title: string; expiresOn?: string | null } | null; carePlanWaiting?: boolean; renewals: IndividualReadinessFacts["renewals"] } | null;
  exclusions: readonly ReadinessExclusion[] | null | undefined;
  /**
   * The profile and staff training the setup items read. `null` = not in
   * hand (unknown). Omitted = legacy caller (setup not counted).
   */
  setup?: ReadinessSetupInput | null;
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
    carePlan: planStack ? planStack.carePlan ?? false : null,
    carePlanWaiting: planStack?.carePlanWaiting,
    today,
    renewals: planStack ? planStack.renewals ?? [] : null,
    exclusions: input.exclusions ?? [],
    ...(input.setup === undefined ? {} : { setup: input.setup ? readinessSetupFacts(input.setup) : null }),
    admittedOn: input.setup?.profile?.enrolledOn ?? "",
  });
}

export interface ReadinessSetupInput {
  profile: Pick<IndividualProfile, "diagnosis" | "allergies" | "allergiesStamp" | "guardians" | "providerContacts"> & { enrolledOn?: string };
  staffTraining: readonly unknown[];
  /** How many staff work at the person's home now, when known. */
  staffAtHouse?: number;
}

/** Read the setup essentials from the profile and the plan stack. */
export function readinessSetupFacts(input: ReadinessSetupInput): ReadinessSetupFacts {
  const { profile } = input;
  const allergies = (profile.allergies ?? []).length > 0 ? "listed" : profile.allergiesStamp ? "none" : "missing";
  return {
    diagnosis: Boolean(profile.diagnosis?.trim()),
    allergies,
    contacts: (profile.guardians ?? []).length,
    physician: (profile.providerContacts ?? []).some(isPhysicianContact),
    staffWithTraining: input.staffTraining.length,
    staffAtHouse: input.staffAtHouse,
  };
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
    ...READINESS_SETUP_ITEMS.map((item) => item.key),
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
  const setup = READINESS_SETUP_ITEMS.find((item) => item.key === itemKey);
  if (setup) return setup.label;
  const consent = consentTypes.find((type) => consentItemKey(type.id) === itemKey);
  return consent?.label ?? itemKey;
}
