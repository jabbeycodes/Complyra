/**
 * qaCatalog.ts — how every QA audit item (data/qaAudit.ts QA_ITEMS, the
 * digitized form of the agency's QA spreadsheet) counts toward the two
 * compliance scores (founder spec, 2026-12-07: the compliance score is TWO
 * scores, Agency and DMH, and the QA grade counts toward the program
 * site's compliance picture).
 *
 * Per item:
 *  - `mode`:
 *      "record" — the obligation is ALREADY scored from ComplyRer's own
 *                 records in the Agency/DMH pools (consents, ISP
 *                 acknowledgments, annual health renewals, delegations,
 *                 drills, the safety report, equipment logs). The
 *                 auditor's answer is NOT counted again, so nothing is
 *                 scored twice; `coveredBy` names the record item.
 *      "audit"  — only the auditor's visit can see it (home clean, kit
 *                 stocked, binder present…). The latest FINALIZED QA
 *                 audit's answer counts in the score `feeds` names.
 *  - `feeds`: "dmh" when a Missouri certification standard covers the
 *    item (cite given: 9 CSR 45-5.010(4) per the DMH OLC Environmental
 *    and Individual Record checklists for certified providers), otherwise
 *    "agency" (the agency's own expectation).
 *
 * The QA score itself always counts EVERY graded item (both modes): it is
 * the auditor's grade of the house, exactly as the audit scored it.
 */

export type QaMode = "record" | "audit";
export type QaFeeds = "dmh" | "agency";

export interface QaDigitalItem {
  itemId: string;
  mode: QaMode;
  feeds: QaFeeds;
  /** "record" items: the Agency/DMH item that already scores this obligation. */
  coveredBy?: string;
  /** DMH-fed items: the certification standard, as the OLC checklist cites it. */
  cite?: string;
}

const H = (n: string) => `9 CSR 45-5.010(4)${n}`;

/** One entry per QA_ITEMS id — tests assert the catalogs line up exactly. */
export const QA_DIGITAL_ITEMS: QaDigitalItem[] = [
  // Home environment
  { itemId: "home.personalized-decor", mode: "audit", feeds: "dmh", cite: H("(D)10") },
  { itemId: "home.clean-odor-free", mode: "audit", feeds: "dmh", cite: H("(H)17") },
  { itemId: "home.no-maintenance-hazards", mode: "audit", feeds: "dmh", cite: H("(H)21") },
  { itemId: "home.individuals-neat-clean", mode: "audit", feeds: "agency" },
  { itemId: "home.no-phi-visible", mode: "audit", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.no-med-labels-visible", mode: "audit", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.computer-secured", mode: "audit", feeds: "dmh", cite: H("(E)17") },
  { itemId: "home.rights-limits-documented", mode: "audit", feeds: "dmh", cite: H("(E)8") },
  // Health & safety
  { itemId: "safety.evac-maps-posted", mode: "audit", feeds: "dmh", cite: H("(H)26") },
  { itemId: "safety.emergency-numbers-posted", mode: "audit", feeds: "dmh", cite: H("(H)25") },
  { itemId: "safety.water-temp-log", mode: "audit", feeds: "dmh", cite: H("(H)24") },
  { itemId: "safety.detectors-tested", mode: "audit", feeds: "dmh", cite: `${H("(H)30")}, (H)32` },
  { itemId: "safety.extinguisher-inspected", mode: "audit", feeds: "dmh", cite: H("(H)29") },
  { itemId: "safety.flashlight", mode: "audit", feeds: "agency" },
  { itemId: "safety.first-aid-kit", mode: "audit", feeds: "dmh", cite: H("(H)33") },
  { itemId: "safety.cpr-shields", mode: "audit", feeds: "agency" },
  { itemId: "safety.vitals-equipment", mode: "audit", feeds: "agency" },
  { itemId: "safety.food-supply", mode: "audit", feeds: "dmh", cite: H("(H)39") },
  { itemId: "safety.drinking-water", mode: "audit", feeds: "dmh", cite: H("(H)39") },
  { itemId: "safety.prescribed-meds", mode: "audit", feeds: "dmh", cite: H("(H)14") },
  { itemId: "safety.prn-meds", mode: "audit", feeds: "dmh", cite: H("(H)14") },
  // Individual record (per Individual)
  { itemId: "record.profile-current", mode: "audit", feeds: "agency" },
  { itemId: "record.guardianship", mode: "audit", feeds: "dmh", cite: H("(H)37") },
  { itemId: "record.identifying-docs", mode: "audit", feeds: "agency" },
  { itemId: "record.insurance", mode: "audit", feeds: "dmh", cite: H("(H)37") },
  { itemId: "record.guardian-consents", mode: "record", feeds: "dmh", coveredBy: "Consents (DMH): each guardian consent scored current / expiring / expired", cite: H("(E)17") },
  { itemId: "record.rights-signed", mode: "record", feeds: "dmh", coveredBy: "Consents (DMH): the annual rights acknowledgement", cite: H("(E)5") },
  { itemId: "record.rights-limits-due-process", mode: "audit", feeds: "dmh", cite: H("(E)8") },
  { itemId: "record.isp-signed", mode: "audit", feeds: "dmh", cite: H("(H)1") },
  { itemId: "record.isp-ack-all-staff", mode: "record", feeds: "dmh", coveredBy: "Register (DMH): PCSP/ISP acknowledgment, one per staff member", cite: H("(H)1") },
  { itemId: "record.iep", mode: "audit", feeds: "agency" },
  { itemId: "record.monthly-reviews", mode: "audit", feeds: "agency" },
  { itemId: "record.rn-reviews", mode: "audit", feeds: "dmh", cite: H("(H)14") },
  { itemId: "record.assessments", mode: "audit", feeds: "agency" },
  { itemId: "record.annual-physical", mode: "record", feeds: "dmh", coveredBy: "Annual health (DMH): annual physical renewal on the chart", cite: H("(H)3") },
  { itemId: "record.vision-dental", mode: "record", feeds: "dmh", coveredBy: "Annual health (DMH): dental and vision renewals on the chart", cite: H("(H)4") },
  { itemId: "record.immunizations", mode: "record", feeds: "dmh", coveredBy: "Annual health (DMH): flu immunization renewal on the chart", cite: H("(H)10") },
  { itemId: "record.med-orders", mode: "record", feeds: "dmh", coveredBy: "Annual health (DMH): annual medication & equipment orders on the chart", cite: H("(H)14") },
  { itemId: "record.delegations-signed", mode: "record", feeds: "dmh", coveredBy: "Register (DMH): nursing delegation sign-offs", cite: "9 CSR 45-3.070" },
  { itemId: "record.lease", mode: "audit", feeds: "dmh", cite: H("(D)4") },
  { itemId: "record.inventory", mode: "audit", feeds: "agency" },
  // Emergency book
  { itemId: "emergency.contacts", mode: "audit", feeds: "dmh", cite: H("(H)25") },
  { itemId: "emergency.site-plans", mode: "audit", feeds: "dmh", cite: `${H("(H)26")}, (H)38` },
  { itemId: "emergency.evac-map", mode: "audit", feeds: "dmh", cite: H("(H)26") },
  { itemId: "emergency.drills-on-schedule", mode: "record", feeds: "dmh", coveredBy: "Drills: fire + disaster each quarter and the 6-month medical drill (DMH); the agency's monthly drill schedule (Agency)", cite: H("(H)27") },
  { itemId: "emergency.new-admission-drills", mode: "record", feeds: "dmh", coveredBy: "Drills (DMH): a drill within 7 days of each move-in", cite: "DMH OLC drill guidance (2024-10-07)" },
  { itemId: "emergency.safety-report", mode: "record", feeds: "dmh", coveredBy: "Home safety report (DMH): the monthly report", cite: `${H("(H)24")}, (H)30, (H)32` },
  { itemId: "emergency.cleaning-checklists", mode: "audit", feeds: "agency" },
  { itemId: "emergency.menus", mode: "audit", feeds: "agency" },
  { itemId: "emergency.census", mode: "audit", feeds: "agency" },
  { itemId: "emergency.equipment-log", mode: "record", feeds: "dmh", coveredBy: "Adaptive equipment (DMH): the monthly equipment logs", cite: H("(H)42") },
  { itemId: "emergency.meeting-minutes", mode: "audit", feeds: "agency" },
  // Other documentation
  { itemId: "docs.policy-binder", mode: "audit", feeds: "agency" },
  { itemId: "docs.labor-posters", mode: "audit", feeds: "agency" },
  { itemId: "docs.notes-match-isp", mode: "audit", feeds: "dmh", cite: H("(H)1") },
  { itemId: "docs.controlled-med-count", mode: "audit", feeds: "dmh", cite: H("(H)14") },
  // Finances
  { itemId: "finance.petty-cash", mode: "audit", feeds: "agency" },
  { itemId: "finance.personal-funds", mode: "audit", feeds: "agency" },
  { itemId: "finance.receipts", mode: "audit", feeds: "agency" },
  // Vehicle (all N/A when the home has no vehicle)
  { itemId: "vehicle.face-sheet", mode: "audit", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.mileage-log", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.phone-numbers", mode: "audit", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.emergency-procedure", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.accident-forms", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.insurance", mode: "audit", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.clean", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.first-aid-kit", mode: "audit", feeds: "dmh", cite: H("(H)33") },
  { itemId: "vehicle.cpr-shields", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.flashlight", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.ice-scraper", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.blankets-gloves", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.fire-extinguisher", mode: "audit", feeds: "agency" },
  { itemId: "vehicle.oil-change", mode: "audit", feeds: "dmh", cite: H("(C)5") },
  { itemId: "vehicle.no-phi-visible", mode: "audit", feeds: "dmh", cite: H("(E)17") },
];

export const QA_DIGITAL_BY_ID: Record<string, QaDigitalItem> = Object.fromEntries(
  QA_DIGITAL_ITEMS.map((item) => [item.itemId, item]),
);
