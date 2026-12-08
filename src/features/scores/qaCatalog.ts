/**
 * qaCatalog.ts — how every Quality Assurance checklist item is DIGITIZED
 * for the live Quality Assurance score (founder spec, 2026-12-07: "take
 * what can be implemented in the houses, make it digital … name it the
 * Quality Assurance score").
 *
 * The item list itself is the existing QA_ITEMS catalog (data/qaAudit.ts,
 * Complyrer-original wording, one entry per topic of the agency's paper
 * QA review). This file adds, per item:
 *
 *  - `mode`:
 *      "auto"  — computed live from records ComplyRer already holds
 *                (clinical renewals, consents, ISP acknowledgments,
 *                delegations, drills, safety reports, equipment logs,
 *                mileage trips, profile photos).
 *      "check" — answered Yes / No / N/A (plus a reading where the paper
 *                form captures one) during the periodic QA walk-through
 *                a house manager, program manager or QA reviewer
 *                completes in-app (data/qaSiteChecks.ts).
 *  - `feeds`: which compliance score the item's CHECK answer also counts
 *    in. "dmh" when a Missouri certification standard covers it (cite
 *    given, 9 CSR 45-5.010(4) per the DMH OLC Environmental and
 *    Individual Record checklists, 2024-04-04), otherwise "agency" (the
 *    agency's own internal expectation). AUTO items are NOT re-counted in
 *    the DMH / Agency pools — their source records already count there —
 *    so nothing is scored twice.
 *  - `reading`: a value the walk-through captures with the answer. A
 *    reading can fail the item on its own (water over 120 °F, an expired
 *    first-aid kit, an extinguisher tag over a year old).
 *
 * Items left OUT of the digital review (the paper form's second,
 * in-home copy of the Individual Book) are listed in QA_OUT_OF_SCOPE
 * with the reason, so the report and the UI can say what is not tracked.
 */

export type QaMode = "auto" | "check";
export type QaFeeds = "dmh" | "agency";

export type QaAutoRule =
  | "profile_photo"
  | "guardian_consents"
  | "rights_signed"
  | "isp_ack_all_staff"
  | "annual_physical"
  | "vision_dental"
  | "immunizations"
  | "med_orders"
  | "delegations_signed"
  | "drills_on_schedule"
  | "new_admission_drills"
  | "safety_report"
  | "equipment_log"
  | "mileage_log";

export type QaReading =
  /** Hot-water temperature at the tap, °F. Over `maxF` fails the item. */
  | { kind: "temperatureF"; label: string; maxF: number }
  /** An expiration date. Past = fail; within 30 days = expiring. */
  | { kind: "expiresOn"; label: string }
  /** Date of the last inspection/service. Older than `maxAgeDays` fails. */
  | { kind: "lastDoneOn"; label: string; maxAgeDays: number };

export interface QaDigitalItem {
  itemId: string;
  mode: QaMode;
  feeds: QaFeeds;
  /** AUTO items: which live rule computes them. */
  auto?: QaAutoRule;
  /** DMH-fed items: the certification standard, as the OLC checklist cites it. */
  cite?: string;
  reading?: QaReading;
}

const H = (n: string) => `9 CSR 45-5.010(4)${n}`;

/** One entry per QA_ITEMS id — tests assert the catalogs line up exactly. */
export const QA_DIGITAL_ITEMS: QaDigitalItem[] = [
  // Home environment
  { itemId: "home.personalized-decor", mode: "check", feeds: "dmh", cite: H("(D)10") },
  { itemId: "home.clean-odor-free", mode: "check", feeds: "dmh", cite: H("(H)17") },
  { itemId: "home.no-maintenance-hazards", mode: "check", feeds: "dmh", cite: H("(H)21") },
  { itemId: "home.individuals-neat-clean", mode: "check", feeds: "agency" },
  { itemId: "home.no-phi-visible", mode: "check", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.no-med-labels-visible", mode: "check", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.computer-secured", mode: "check", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.rights-limits-documented", mode: "check", feeds: "dmh", cite: H("(E)8") },
  // Health & safety
  { itemId: "safety.evac-maps-posted", mode: "check", feeds: "dmh", cite: H("(H)26") },
  { itemId: "safety.emergency-numbers-posted", mode: "check", feeds: "dmh", cite: H("(H)25") },
  {
    itemId: "safety.water-temp-log", mode: "check", feeds: "dmh", cite: H("(H)24"),
    reading: { kind: "temperatureF", label: "Hot-water temperature today (°F)", maxF: 120 },
  },
  { itemId: "safety.detectors-tested", mode: "check", feeds: "dmh", cite: `${H("(H)30")}, (H)32` },
  {
    itemId: "safety.extinguisher-inspected", mode: "check", feeds: "dmh", cite: H("(H)29"),
    reading: { kind: "lastDoneOn", label: "Inspection tag date", maxAgeDays: 365 },
  },
  { itemId: "safety.flashlight", mode: "check", feeds: "agency" },
  {
    itemId: "safety.first-aid-kit", mode: "check", feeds: "dmh", cite: H("(H)33"),
    reading: { kind: "expiresOn", label: "First-aid kit expires" },
  },
  { itemId: "safety.cpr-shields", mode: "check", feeds: "agency" },
  { itemId: "safety.vitals-equipment", mode: "check", feeds: "agency" },
  { itemId: "safety.food-supply", mode: "check", feeds: "dmh", cite: H("(H)39") },
  { itemId: "safety.drinking-water", mode: "check", feeds: "dmh", cite: H("(H)39") },
  { itemId: "safety.prescribed-meds", mode: "check", feeds: "dmh", cite: H("(H)14") },
  { itemId: "safety.prn-meds", mode: "check", feeds: "dmh", cite: H("(H)14") },
  // Individual record (per Individual)
  { itemId: "record.profile-current", mode: "auto", feeds: "agency", auto: "profile_photo" },
  { itemId: "record.guardianship", mode: "check", feeds: "dmh", cite: H("(H)37") },
  { itemId: "record.identifying-docs", mode: "check", feeds: "agency" },
  { itemId: "record.insurance", mode: "check", feeds: "dmh", cite: H("(H)37") },
  { itemId: "record.guardian-consents", mode: "auto", feeds: "dmh", auto: "guardian_consents", cite: H("(E)17") },
  { itemId: "record.rights-signed", mode: "auto", feeds: "dmh", auto: "rights_signed", cite: H("(E)5") },
  { itemId: "record.rights-limits-due-process", mode: "check", feeds: "dmh", cite: H("(E)8") },
  { itemId: "record.isp-signed", mode: "check", feeds: "dmh", cite: H("(H)1") },
  { itemId: "record.isp-ack-all-staff", mode: "auto", feeds: "dmh", auto: "isp_ack_all_staff", cite: H("(H)1") },
  { itemId: "record.iep", mode: "check", feeds: "agency" },
  { itemId: "record.monthly-reviews", mode: "check", feeds: "agency" },
  { itemId: "record.rn-reviews", mode: "check", feeds: "dmh", cite: H("(H)14") },
  { itemId: "record.assessments", mode: "check", feeds: "agency" },
  { itemId: "record.annual-physical", mode: "auto", feeds: "dmh", auto: "annual_physical", cite: H("(H)3") },
  { itemId: "record.vision-dental", mode: "auto", feeds: "dmh", auto: "vision_dental", cite: H("(H)4") },
  { itemId: "record.immunizations", mode: "auto", feeds: "dmh", auto: "immunizations", cite: H("(H)10") },
  { itemId: "record.med-orders", mode: "auto", feeds: "dmh", auto: "med_orders", cite: H("(H)14") },
  { itemId: "record.delegations-signed", mode: "auto", feeds: "dmh", auto: "delegations_signed", cite: "9 CSR 45-3.070" },
  { itemId: "record.lease", mode: "check", feeds: "dmh", cite: H("(D)4") },
  { itemId: "record.inventory", mode: "check", feeds: "agency" },
  // Emergency book
  { itemId: "emergency.contacts", mode: "check", feeds: "dmh", cite: H("(H)25") },
  { itemId: "emergency.site-plans", mode: "check", feeds: "dmh", cite: `${H("(H)26")}, (H)38` },
  { itemId: "emergency.evac-map", mode: "check", feeds: "dmh", cite: H("(H)26") },
  { itemId: "emergency.drills-on-schedule", mode: "auto", feeds: "dmh", auto: "drills_on_schedule", cite: H("(H)27") },
  { itemId: "emergency.new-admission-drills", mode: "auto", feeds: "dmh", auto: "new_admission_drills", cite: "DMH OLC drill guidance (2024-10-07)" },
  { itemId: "emergency.safety-report", mode: "auto", feeds: "dmh", auto: "safety_report", cite: `${H("(H)24")}, (H)30, (H)32` },
  { itemId: "emergency.cleaning-checklists", mode: "check", feeds: "agency" },
  { itemId: "emergency.menus", mode: "check", feeds: "agency" },
  { itemId: "emergency.census", mode: "check", feeds: "agency" },
  { itemId: "emergency.equipment-log", mode: "auto", feeds: "dmh", auto: "equipment_log", cite: H("(H)42") },
  { itemId: "emergency.meeting-minutes", mode: "check", feeds: "agency" },
  // Other documentation
  { itemId: "docs.policy-binder", mode: "check", feeds: "agency" },
  { itemId: "docs.labor-posters", mode: "check", feeds: "agency" },
  { itemId: "docs.notes-match-isp", mode: "check", feeds: "dmh", cite: H("(H)1") },
  { itemId: "docs.controlled-med-count", mode: "check", feeds: "agency" },
  // Finances
  { itemId: "finance.petty-cash", mode: "check", feeds: "agency" },
  { itemId: "finance.personal-funds", mode: "check", feeds: "agency" },
  { itemId: "finance.receipts", mode: "check", feeds: "agency" },
  // Vehicle (all N/A when the home has no vehicle)
  { itemId: "vehicle.face-sheet", mode: "check", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.mileage-log", mode: "auto", feeds: "agency", auto: "mileage_log" },
  { itemId: "vehicle.phone-numbers", mode: "check", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.emergency-procedure", mode: "check", feeds: "agency" },
  { itemId: "vehicle.accident-forms", mode: "check", feeds: "agency" },
  { itemId: "vehicle.insurance", mode: "check", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.clean", mode: "check", feeds: "agency" },
  {
    itemId: "vehicle.first-aid-kit", mode: "check", feeds: "dmh", cite: H("(H)33"),
    reading: { kind: "expiresOn", label: "Vehicle first-aid kit expires" },
  },
  { itemId: "vehicle.cpr-shields", mode: "check", feeds: "agency" },
  { itemId: "vehicle.flashlight", mode: "check", feeds: "agency" },
  { itemId: "vehicle.ice-scraper", mode: "check", feeds: "agency" },
  { itemId: "vehicle.blankets-gloves", mode: "check", feeds: "agency" },
  { itemId: "vehicle.fire-extinguisher", mode: "check", feeds: "agency" },
  { itemId: "vehicle.oil-change", mode: "check", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.no-phi-visible", mode: "check", feeds: "dmh", cite: H("(E)17") },
];

export const QA_DIGITAL_BY_ID: Record<string, QaDigitalItem> = Object.fromEntries(
  QA_DIGITAL_ITEMS.map((item) => [item.itemId, item]),
);

/** Items the walk-through asks about (CHECK mode), in catalog order. */
export const QA_CHECK_ITEM_IDS = QA_DIGITAL_ITEMS.filter((i) => i.mode === "check").map((i) => i.itemId);

/**
 * Paper-form lines NOT carried into the digital review, with the reason.
 * Shown under the QA donut ("Not tracked here") and in the lane report.
 */
export const QA_OUT_OF_SCOPE: { topic: string; reason: string }[] = [
  {
    topic: "Second copy of every Individual Book line, checked again in the in-home (ISL) binder",
    reason:
      "ComplyRer's chart is the one record for each Individual, so each record line is scored once. The paper copy kept in the home is not a separate record to score.",
  },
  {
    topic: "Surveyor comments column",
    reason: "Founder direction: comments are ignored. The walk-through keeps an optional note per item, but it never affects the score.",
  },
];

/** True when a vehicle item is N/A because the home has no vehicle. */
export function isVehicleItem(itemId: string): boolean {
  return itemId.startsWith("vehicle.");
}
