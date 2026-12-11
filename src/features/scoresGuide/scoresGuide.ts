/**
 * scoresGuide.ts — the content behind "Scores & what they mean" (founder
 * build, 2026-12-10): every score, donut and tracker in the platform, what
 * it measures, what counts, what raises it, and what 100% takes.
 *
 * ACCURACY LAW: no definition here is written from memory. Each section
 * was mapped from the code that computes the figure, and wherever the
 * surface itself states its basis, the guide quotes it by CALLING THE SAME
 * FUNCTION the surface calls (requirementPopulation for house scores,
 * scoreRollup for the Agency / DMH / QA cards, SCORE_LABELS for the card
 * "about" lines, QA_RESULT_LABELS for audit answers, READINESS_VERDICT_LABELS
 * for the verdict). Figures are the standard settings — the same platform
 * defaults the engines fall back to (rules catalog, training gate) — never
 * a number typed into copy. guideFactsFrom still takes rule overrides so
 * tests can prove the copy follows the figures.
 *
 * Pure: no React, no I/O. The page (ScoresGuidePage.tsx) renders this;
 * scoresGuide.test.ts pins every quoted figure to its source constant.
 */
import { categories, type Category, type Requirement } from "../../domain";
import { MONTHLY_DUE_DAY } from "../../data/monthlyChecks";
import { QA_ITEMS, QA_RESULT_LABELS } from "../../data/qaAudit";
import {
  DEFAULT_OPERATING_RULES,
  type OperatingRules,
  type RolesCharged,
} from "../../data/rules";
import { READINESS_VERDICT_LABELS } from "../../data/staffReadiness";
import type { TrainingHourRules } from "../../data/types";
import { CONSENT_ITEM_CATEGORY } from "../overview/consentCompliance";
import { requirementPopulation } from "../overview/requirementPopulation";
import { DEFAULT_TRAINING_HOUR_RULES, TRAINING_LINE_MAX_HOURS } from "../training/gate";
import { SCORE_LABELS, scoreRollup, type ItemState, type ScoreItem, type ScoreKind } from "../scores/scoreModel";

/* ------------------------------------------------------------------ */
/* Address                                                             */
/* ------------------------------------------------------------------ */

/** The page key (App's page state). The route slug is "scores". */
export const SCORES_GUIDE_PAGE = "Scores guide";
export const SCORES_GUIDE_TITLE = "Scores & what they mean";
export const SCORES_GUIDE_DESCRIPTION =
  "Every score, donut and tracker in Complyrer: what it measures, what counts, what raises it, and what it takes to reach 100%.";
/**
 * The guide's one intro line (T174). Every entry point — the #/scores page
 * and the phone's My Hub — renders this same sentence: the guide states the
 * standard settings, and each section says in plain words where the agency
 * can change a value.
 */
export const SCORES_GUIDE_INTRO =
  "Hours, minutes and points below are the standard settings. Your agency can change some of them.";

export type GuideSectionId =
  | "readiness"
  | "training"
  | "dashboard"
  | "agency"
  | "dmh"
  | "qa"
  | "house"
  | "qa-audit"
  | "points";

/** One anchor per section — the "How is this scored?" links land here. */
export const GUIDE_ANCHORS: Record<GuideSectionId, string> = {
  readiness: "scores-readiness",
  training: "scores-training",
  dashboard: "scores-dashboard",
  agency: "scores-agency",
  dmh: "scores-dmh",
  qa: "scores-qa",
  house: "scores-house",
  "qa-audit": "scores-qa-audit",
  points: "scores-points",
};

/** The guide address for one section: `#/scores#scores-qa`. */
export function scoresGuideHref(section?: GuideSectionId): string {
  return section ? `#/scores#${GUIDE_ANCHORS[section]}` : "#/scores";
}

/** Which guide section explains a Dashboard score card. */
export function guideSectionForScore(kind: ScoreKind): GuideSectionId {
  return kind;
}

/* ------------------------------------------------------------------ */
/* Facts (the numbers the copy quotes)                                 */
/* ------------------------------------------------------------------ */

export interface GuideFacts {
  /** Training hours needed before in-ratio work (rule training.in_ratio_min_hours). */
  minHours: number;
  /** Of those, hours with the House Manager (training.in_ratio_min_hm_hours). */
  minHmHours: number;
  /** One dated training line counts at most this many hours. */
  lineMaxHours: number;
  pointsPerLateItem: number;
  writeupThreshold: number;
  warningLevels: number[];
  lateClockInMinutes: number;
  noteGraceMinutes: number;
  lateRecordingAfterHours: number;
  disputeWindowDays: number;
  resetAfterWriteup: boolean;
  rolesCharged: RolesCharged;
  recognitionMonthlyCap: number;
  /** Standard monthly due day for drills, safety reports and equipment logs. */
  monthlyDueDay: number;
}

export function guideFactsFrom(
  operating: OperatingRules = DEFAULT_OPERATING_RULES,
  hours: TrainingHourRules = DEFAULT_TRAINING_HOUR_RULES,
): GuideFacts {
  return {
    minHours: hours.minHours,
    // Same clamp as the training gate: House Manager hours are part of the
    // total, never on top of it.
    minHmHours: Math.min(hours.minHmHours, hours.minHours),
    lineMaxHours: TRAINING_LINE_MAX_HOURS,
    pointsPerLateItem: Math.max(1, Math.trunc(operating.pointsPerLateItem)),
    writeupThreshold: operating.writeupThreshold,
    warningLevels: [...operating.warningLevels].sort((a, b) => a - b),
    lateClockInMinutes: operating.lateClockInMinutes,
    noteGraceMinutes: operating.noteGraceMinutes,
    lateRecordingAfterHours: operating.lateRecordingAfterHours,
    disputeWindowDays: operating.disputeWindowDays,
    resetAfterWriteup: operating.resetAfterWriteup,
    rolesCharged: operating.rolesCharged,
    recognitionMonthlyCap: operating.recognitionMonthlyCap,
    monthlyDueDay: MONTHLY_DUE_DAY,
  };
}

/* ------------------------------------------------------------------ */
/* Surface wording, produced by the surfaces' own functions            */
/* ------------------------------------------------------------------ */

function sampleRequirement(id: string, status: Requirement["status"], category: Category): Requirement {
  return {
    id,
    title: "Sample",
    person: "",
    site: "Sample house",
    category,
    owner: "",
    role: "",
    due: "",
    status,
    source: "",
    page: 0,
    frequency: "",
    evidence: "",
  };
}

/**
 * The house score's basis + explanation exactly as the house surfaces
 * print them (requirementPopulation), for a sample house with 7 of 10
 * items complete and 1 waiting for review.
 */
export function houseSurfaceWording(): { basis: string; explanation: string } {
  const register = categories[0];
  const consent = CONSENT_ITEM_CATEGORY as Category;
  const items: Requirement[] = [
    ...Array.from({ length: 6 }, (_, i) => sampleRequirement(`c${i}`, "Compliant", register)),
    sampleRequirement("k1", "Compliant", consent),
    sampleRequirement("r1", "Pending review", register),
    sampleRequirement("d1", "Due soon", register),
    sampleRequirement("o1", "Overdue", consent),
  ];
  const pop = requirementPopulation(items, true, "ready");
  return { basis: pop.basis, explanation: pop.explanation };
}

function sampleScoreItem(kind: ScoreKind, n: number, state: ItemState): ScoreItem {
  return {
    id: `${kind}-${n}`,
    kind,
    siteId: "s",
    siteName: "Sample house",
    individualId: null,
    individualName: null,
    title: "Sample",
    detail: "",
    state,
    due: null,
    source: "requirements",
  };
}

/** A Dashboard card's basis line exactly as ScoreCard prints it (scoreRollup). */
export function scoreCardWording(kind: ScoreKind): string {
  const states: ItemState[] =
    kind === "qa"
      ? ["met", "met", "met", "met", "met", "met", "met", "missing"]
      : ["met", "met", "met", "met", "met", "expiring", "open", "missing"];
  const items = states.map((state, i) => sampleScoreItem(kind, i, state));
  return scoreRollup(kind, items, "ready").basis;
}

/** The six QA items whose "Not available" is a critical failure. */
export function criticalQaItems(): string[] {
  return QA_ITEMS.filter((item) => item.critical).map((item) => item.text);
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

export type GuidePartKind = "measures" | "counts" | "raises" | "full";

/** The four questions every section answers, in plain words. */
export const PART_HEADINGS: Record<GuidePartKind, string> = {
  measures: "What it measures",
  counts: "What counts",
  raises: "What raises it",
  full: "What 100% takes",
};

export interface GuidePart {
  kind: GuidePartKind;
  lines: string[];
}

export interface GuideQuote {
  /** Where the words appear. */
  where: string;
  text: string;
}

export interface GuideSection {
  id: GuideSectionId;
  anchor: string;
  title: string;
  /** Where you see this score. */
  seenOn: string;
  /** One plain sentence: the score in a nutshell. */
  lead: string;
  parts: GuidePart[];
  /** Words the surface itself prints — quoted, never paraphrased. */
  quotes: GuideQuote[];
  /** Words you will see, with their plain meaning. */
  terms: { term: string; meaning: string }[];
  /** A named list shown after the terms (the critical QA items). */
  lists?: { title: string; items: string[] }[];
  /** Sub-sections shown inside this one (the three Dashboard scores). */
  children?: GuideSection[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function listWords(values: number[], prefix = ""): string {
  const words = values.map((v) => `${prefix}${v}`);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

const ROLES_CHARGED_WORDS: Record<RolesCharged, string> = {
  dsp: "direct support professionals (DSPs)",
  dsp_and_house_manager: "direct support professionals (DSPs) and House Managers",
  everyone: "every role",
};

function readinessSection(f: GuideFacts): GuideSection {
  return {
    id: "readiness",
    anchor: GUIDE_ANCHORS.readiness,
    title: "Ready to work and My compliance",
    seenOn: "Employee Hub → My compliance, the My compliance card on your Overview, and My Hub on the phone.",
    lead: `Two things sit here: a verdict (${READINESS_VERDICT_LABELS.ready} or ${READINESS_VERDICT_LABELS.not_ready}) and a percent of your items that are current.`,
    parts: [
      {
        kind: "measures",
        lines: [
          "Whether you are cleared to work today, and how many of your own requirements are up to date.",
          "It is always about you — the house filter never changes it.",
        ],
      },
      {
        kind: "counts",
        lines: [
          `The verdict reads ${READINESS_VERDICT_LABELS.not_ready} when any requirement for your role is missing or expired.`,
          `It also reads ${READINESS_VERDICT_LABELS.not_ready} when a required New Hire Binder item is not done: missing, expired, returned, training still in progress, or a document you uploaded that HR has not checked yet.`,
          "Each thing holding you back is listed by name.",
          `Items that are only "Due soon" still count as ${READINESS_VERDICT_LABELS.ready}. They are current today.`,
          "Optional binder items never count against you.",
          `If nothing has been set up for you yet, the verdict is ${READINESS_VERDICT_LABELS.not_ready} with "Readiness not assessed". Having no items is never a pass.`,
          'The percent is: items marked "Current" ÷ every requirement for your role. Items "Due soon" are in the total but not yet counted as current.',
        ],
      },
      {
        kind: "raises",
        lines: [
          "Upload or renew what is missing or expired. Once HR checks an upload, it counts.",
          "Renew items that are due soon, so they show as Current again.",
          `Finish your in-home training checklist (${plural(f.minHours, "hour")} — see Training hours below).`,
        ],
      },
      {
        kind: "full",
        lines: [
          `${READINESS_VERDICT_LABELS.ready}: nothing missing or expired, every required binder item done, and your training checklist cleared (see Training hours below).`,
          "100% current: every one of your requirements is Current — none missing, none expired, none due soon.",
        ],
      },
    ],
    quotes: [],
    terms: [
      { term: "Current", meaning: "Done and in date." },
      { term: "Due soon", meaning: "Still in date, but needs renewing soon." },
      { term: "Missing or expired", meaning: "Not on file, or out of date." },
    ],
  };
}

function trainingSection(f: GuideFacts): GuideSection {
  return {
    id: "training",
    anchor: GUIDE_ANCHORS.training,
    title: "Training hours",
    seenOn: "Your New Hire Binder's training item, the in-home training checklist, and My compliance while training holds you back.",
    lead: `Your agency sets the training hours: ${plural(f.minHours, "hour")} in total, with at least ${f.minHmHours} of those alongside the House Manager.`,
    parts: [
      {
        kind: "measures",
        lines: ["The in-home training you need before you can work in-ratio."],
      },
      {
        kind: "counts",
        lines: [
          `The House Manager hours are part of the ${f.minHours}, never on top of them.`,
          "Hours from training sessions and checklist lines add together.",
          `Lines marked N/A (does not apply) complete the line but add no hours. One dated line counts for at most ${plural(f.lineMaxHours, "hour")}.`,
          "Every required checklist line must be initialed, and none may be overdue.",
        ],
      },
      {
        kind: "raises",
        lines: [
          "Log each training session on a dated line, with its hours.",
          `Train alongside the House Manager until at least ${plural(f.minHmHours, "hour")} are with them.`,
          `While you are short, your training shows "Training hours: X of ${f.minHours} required".`,
          // D41: the waiver now exists in shipped code (training.waive_hours).
          "If you are short, a House Manager or RN can waive the hours for a set period with a written reason. The shortfall still shows, marked waived, with who waived it and why. Only the hours are waived: every line and signature still applies.",
        ],
      },
      {
        kind: "full",
        lines: [
          `Training cleared: ${plural(f.minHours, "hour")} in total (${f.minHmHours} of them with the House Manager), every required line initialed and none overdue, signed by you and countersigned by the House Manager.`,
        ],
      },
    ],
    quotes: [],
    terms: [
      { term: "In-ratio", meaning: "Counted as one of the staff on shift, working without a trainer beside you." },
    ],
  };
}

const POOL_RULES = [
  'Score = items in place ÷ every item in that score. Items "due again soon" are still in place.',
  'Items "due or awaiting review" and items "missing or overdue" count as not yet in place.',
  "A routine joins the score once it is due or done, so the start of a month never lowers a score for work that is not due yet.",
  "Nothing is counted twice. Every house shows the same numbers on its own page and on the dashboards.",
  'The figure appears only when every record it counts has loaded. Until then the card says "Loading…" or "Unavailable".',
  "If your role cannot see a kind of record, it is left out, and the card says so.",
];

function dashboardSections(f: GuideFacts): GuideSection {
  const agency: GuideSection = {
    id: "agency",
    anchor: GUIDE_ANCHORS.agency,
    title: SCORE_LABELS.agency.title,
    seenOn: "Dashboard → Compliance scores, and each house's page.",
    lead: SCORE_LABELS.agency.about,
    parts: [
      { kind: "measures", lines: ["How well each house keeps up the agency's own routines."] },
      {
        kind: "counts",
        lines: [
          "Weekly checklist (with its service log) for each of the last 8 weeks: in place when submitted; missing when not submitted by its deadline (standard: Monday 4:00 p.m.).",
          `The agency's drill schedule, month by month for the last 12 months: in place when every scheduled drill that month is done. A month joins once all are done, or after its due day (standard: the ${f.monthlyDueDay}th).`,
          "Monthly site review: in place when a current review is on file.",
          "A QA audit this quarter or last: in place when the house's latest finalized QA audit is from this quarter or the one before.",
          'QA audit items that are agency practice: "Available" is in place, "Not available" is missing.',
        ],
      },
      {
        kind: "raises",
        lines: [
          "Submit every weekly checklist on time.",
          "Run every scheduled drill in its month.",
          "Keep a current site review on file and finalize a QA audit every quarter.",
          "Fix what the auditor marked Not available before the next audit.",
        ],
      },
      { kind: "full", lines: ["Every agency item in place: no late checklist, no missed drill month, a current site review, a recent QA audit, and every agency QA item Available."] },
    ],
    quotes: [{ where: "The card's basis line (example)", text: scoreCardWording("agency") }],
    terms: [],
  };
  const dmh: GuideSection = {
    id: "dmh",
    anchor: GUIDE_ANCHORS.dmh,
    title: SCORE_LABELS.dmh.title,
    seenOn: "Dashboard → Compliance scores, and each house's page.",
    lead: SCORE_LABELS.dmh.about,
    parts: [
      { kind: "measures", lines: ["What a Missouri DMH certification surveyor checks."] },
      {
        kind: "counts",
        lines: [
          'The requirement register and scored consents: "Compliant" is in place. "Due soon", "Upcoming" and "Pending review" count as not yet in place. "Overdue" and "Expired" are missing.',
          "Each Individual's annual physical, dental exam, vision exam, flu shot, and yearly medication & equipment orders. Due soon still counts as in place; overdue or no record is missing.",
          "A fire drill and a disaster or weather drill (tornado, earthquake, intruder, severe weather) every quarter. Each joins once its quarter ends, or sooner if it is done.",
          "A medical-emergency drill in the last 6 months.",
          "A drill within 7 days of each move-in during the last year.",
          `The monthly home-safety report (detectors, water temperature, extinguishers) with every line checked. A month joins once it is complete, or after its due day (standard: the ${f.monthlyDueDay}th).`,
          "Each adaptive-equipment log, this month and last.",
          'QA audit items that a DMH standard covers: "Available" is in place, "Not available" is missing.',
        ],
      },
      {
        kind: "raises",
        lines: [
          "Complete requirements and get reviews approved — an item waiting for review does not count yet.",
          "Record annual health visits on the chart, run the required drills, and finish each month's safety report and equipment logs.",
        ],
      },
      { kind: "full", lines: ["Every DMH item in place: every register item and consent Compliant, every health visit current, every drill and monthly check done, and every DMH QA item Available."] },
    ],
    quotes: [{ where: "The card's basis line (example)", text: scoreCardWording("dmh") }],
    terms: [],
  };
  const qa: GuideSection = {
    id: "qa",
    anchor: GUIDE_ANCHORS.qa,
    title: SCORE_LABELS.qa.title,
    seenOn: "Dashboard → Compliance scores, and each house's page.",
    lead: SCORE_LABELS.qa.about,
    parts: [
      { kind: "measures", lines: ["The auditor's grade of each house, from its latest finalized QA audit."] },
      {
        kind: "counts",
        lines: [
          `Every graded item: "${QA_RESULT_LABELS.yes}" is in place, "${QA_RESULT_LABELS.no}" is not.`,
          `"${QA_RESULT_LABELS.na}" and "${QA_RESULT_LABELS.skipped}" are left out of the score.`,
          "For one house this equals that audit's own final score. For several houses, it combines their latest audits item by item.",
          "Each QA answer also counts in the Agency or DMH score — unless a record already scores the same thing, so nothing counts twice.",
        ],
      },
      { kind: "raises", lines: ["Fix what was marked Not available, then finalize the next quarter's audit."] },
      { kind: "full", lines: ["Every graded item in the latest audit marked Available."] },
    ],
    quotes: [{ where: "The card's basis line (example)", text: scoreCardWording("qa") }],
    terms: [],
  };
  return {
    id: "dashboard",
    anchor: GUIDE_ANCHORS.dashboard,
    title: "Dashboard scores: Agency, DMH and Quality Assurance",
    seenOn: "Dashboard → Compliance scores, and the score cards on each house's page.",
    lead: "Three separate scores, each a donut. They share the same rules.",
    parts: [{ kind: "counts", lines: POOL_RULES }],
    quotes: [],
    terms: [
      { term: "In place", meaning: "Done and current (includes items due again soon)." },
      { term: "Due / in review", meaning: "Due now, or done and waiting for a manager's review. Not yet counted." },
      { term: "Missing or overdue", meaning: "Not done by its date, expired, failed, or no record." },
    ],
    children: [agency, dmh, qa],
  };
}

function houseSection(): GuideSection {
  const wording = houseSurfaceWording();
  return {
    id: "house",
    anchor: GUIDE_ANCHORS.house,
    title: "House compliance score",
    seenOn: "Overview → house donuts and site cards, the top of each house's page, the Sites list, and the phone's home band.",
    lead: "One pool per house: all its active requirements and its consents, scored together.",
    parts: [
      { kind: "measures", lines: ["How much of a house's requirement register and consents is complete."] },
      {
        kind: "counts",
        lines: [
          "Every active requirement for the house counts, plus its consents once the consent records have loaded.",
          'Only "Compliant" counts as complete.',
          'Items "Pending review", "Due soon", "Upcoming", "Overdue" and "Expired" are in the total but not complete.',
          'Score = complete ÷ all items, rounded to a whole percent. With no items, it reads "Not assessed" — never 100%.',
          'The Overview\'s "Agency current" card is this same pool across the houses in your current filter.',
          "This is not the Agency or DMH score. Those count more kinds of records (drills, checklists, health visits, QA).",
        ],
      },
      {
        kind: "raises",
        lines: [
          "Complete requirements and renew consents.",
          "Get pending reviews approved: an item waiting for review counts as not yet complete until a manager approves it.",
        ],
      },
      { kind: "full", lines: ["Every active requirement and consent for the house Compliant — none waiting for review, due soon, upcoming, overdue or expired."] },
    ],
    quotes: [
      { where: "The score line under each house (example)", text: wording.basis },
      { where: "What the surface says it covers", text: wording.explanation },
    ],
    terms: [
      { term: "Pending review", meaning: "Done, but a manager has not approved it yet." },
      { term: "Upcoming", meaning: "Due later, not done yet." },
    ],
  };
}

function qaAuditSection(): GuideSection {
  const critical = criticalQaItems();
  return {
    id: "qa-audit",
    anchor: GUIDE_ANCHORS["qa-audit"],
    title: "QA audit score",
    seenOn: "QA Review → an audit, the QA badge on a house's page, the QA ranking, and QA on the phone.",
    lead: "The share of decided audit items the auditor marked Available.",
    parts: [
      { kind: "measures", lines: ["One quarterly audit of one house, item by item, plus a score for each section."] },
      {
        kind: "counts",
        lines: [
          `Pass = "${QA_RESULT_LABELS.yes}". Fail = "${QA_RESULT_LABELS.no}".`,
          "Score = Pass ÷ (Pass + Fail), rounded to a whole percent.",
          `Excluded = every other item: marked "${QA_RESULT_LABELS.na}" (the item does not apply here), "${QA_RESULT_LABELS.skipped}" (not assessed), or not answered yet. Excluded items never raise or lower the score.`,
          "Before an audit is finalized, every item must be answered or skipped and every dispute settled. So on a finalized audit, Excluded means Not applicable or Skipped.",
          'While an audit is in progress, the figure is "Score so far" and covers only the items answered.',
          "Items the system proves from records are locked as passes. The system never marks an item as a fail.",
          "If a manager disputes an answer, the auditor's answer stands until the auditor decides. If they approve the dispute, the answer flips.",
        ],
      },
      {
        kind: "raises",
        lines: [
          "Fix what was marked Not available before the next audit.",
          "Dispute an answer you can prove wrong, with a note and a picture or file.",
        ],
      },
      { kind: "full", lines: ["Every decided item Available. Items that do not apply stay out and do not hold the score back."] },
    ],
    quotes: [],
    terms: [
      {
        term: "Critical failure",
        meaning: `A "${QA_RESULT_LABELS.no}" on one of the ${critical.length} critical items listed below.`,
      },
      {
        term: "What a critical failure does",
        meaning:
          "It is flagged as a blocker, whatever the percent is. It is counted on the audit, the QA list, the house's page and the downloaded report, and shown in red on screen.",
      },
      {
        term: "Does it cost extra?",
        meaning:
          "No. It lowers the score like any other fail. But in the QA ranking, when two houses tie on score and trend, the one with fewer critical failures ranks higher.",
      },
      {
        term: "QA ranking",
        meaning: "Houses in order of their latest QA score. Ties go to the house that improved more, then the one with fewer critical failures. Houses never audited come last.",
      },
    ],
    lists: [{ title: "The critical items", items: critical }],
  };
}

function pointsSection(f: GuideFacts): GuideSection {
  const per = plural(f.pointsPerLateItem, "point");
  return {
    id: "points",
    anchor: GUIDE_ANCHORS.points,
    title: "Points",
    seenOn: "Employee Hub → Points, and Points in My Hub on the phone.",
    lead: "Points track lateness. Your balance starts at 0 and is shown as a minus. 0 is the best balance.",
    parts: [
      { kind: "measures", lines: [`Late work. Who can lose points: ${ROLES_CHARGED_WORDS[f.rolesCharged]}.`] },
      {
        kind: "counts",
        lines: [
          `You lose ${per} for a late shift note: saved more than ${plural(f.noteGraceMinutes, "minute")} after your shift block ends.`,
          `You lose ${per} for a late medication recording: recorded more than ${plural(f.lateRecordingAfterHours, "hour")} after the dose's window closes.`,
          `You lose ${per} for a late clock-in: more than ${plural(f.lateClockInMinutes, "minute")} after your scheduled start.`,
          "Each late item costs points only once.",
          `You see a warning when your balance reaches ${listWords(f.warningLevels, "−")}.`,
          `At −${f.writeupThreshold}, a write-up is flagged for a manager. The manager issues it (verbal, then written, then final warning) or waives it with a reason. A waived write-up adds nothing to your record, and the balance stays.`,
        ],
      },
      {
        kind: "raises",
        lines: [
          `Dispute a point within ${plural(f.disputeWindowDays, "day")}, saying why it is wrong. A manager removes it or keeps it, with a reason.`,
          "A manager can also remove a point at any time, with a reason. A removed point stops counting.",
          f.resetAfterWriteup
            ? "When a write-up is issued, your balance returns to 0. The history is kept."
            : "Your agency keeps the balance after a write-up is issued.",
        ],
      },
      { kind: "full", lines: ["Points have no 100%. The goal is a balance of 0: nothing late, or every late item removed."] },
    ],
    quotes: [],
    terms: [
      {
        term: "Recognition points",
        meaning: `A separate thank-you. A manager can award at least 1 and up to ${f.recognitionMonthlyCap} recognition points a month in total. They do not change your lateness balance, and the weekly winner selection does not use them.`,
      },
    ],
  };
}

/** Every section of the guide, in page order. */
export function scoresGuideSections(facts: GuideFacts = guideFactsFrom()): GuideSection[] {
  return [
    readinessSection(facts),
    trainingSection(facts),
    dashboardSections(facts),
    houseSection(),
    qaAuditSection(),
    pointsSection(facts),
  ];
}

/** Every anchor the page renders (sections and their children). */
export function renderedAnchors(sections: GuideSection[]): string[] {
  return sections.flatMap((s) => [s.anchor, ...(s.children ?? []).map((c) => c.anchor)]);
}
