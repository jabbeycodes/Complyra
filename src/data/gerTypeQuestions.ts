/**
 * T836: the questions an event type adds to an event report. One table, read
 * by both forms, the submit check, the report, its print and the PDF.
 *
 * Every question starts blank and "No" is an answer, so a report never says
 * something nobody checked. A draft may leave them blank; submitting may not.
 */
import type { GerEventType, GerStatus } from "./ger";

/** Answers by question key. A key that is absent was not answered. */
export type GerTypeDetails = Record<string, string>;

export interface GerAsk {
  key: string;
  label: string;
  /** Pick one. Without these, the answer is written. */
  options?: readonly string[];
  /** What one answer goes on to ask. */
  then?: Readonly<Record<string, readonly GerAsk[]>>;
  hint?: string;
  /** Who this asks about telling. Shown with the report's notifications. */
  told?: string;
}

// An unseen fall is handled as a possible head injury, so a blank Witnesses box is not enough.
const SEEN: GerAsk = {
  key: "seen", label: "Did anyone see the fall?", options: ["Yes, it was witnessed", "No, they were found", "No, they told staff"],
};
const INJURY: GerAsk = { key: "injury", label: "What is the injury?", hint: "For example: bruise, cut, swelling" };
const BODY_PART: GerAsk = { key: "bodyPart", label: "Where on the body?", hint: "For example: left knee" };
const HURT: GerAsk = {
  key: "hurt", label: "Were they hurt?", options: ["Yes", "No", "Not sure"], then: { Yes: [INJURY, BODY_PART] },
};
const HEAD: GerAsk = { key: "head", label: "Did they hit their head?", options: ["Yes", "No", "Not sure"] };
// What staff did, not what they should do: no protocol is implied, and "None" is an answer.
const HEAD_CHECKS: readonly GerAsk[] = [
  { key: "headChecks", label: "What was done to check for a head injury, and when?", hint: "If nothing was done, write None." },
  { key: "headWho", label: "Who checked them, and who was told about their head?", hint: "Names and roles. If nobody, write Nobody." },
];
const FALL_HEAD: GerAsk = { ...HEAD, then: { Yes: HEAD_CHECKS, "Not sure": HEAD_CHECKS } };
const VITALS: GerAsk = {
  key: "vitals", label: "Were vital signs checked?", options: ["Yes", "No"],
  then: {
    Yes: [{ key: "vitalsReading", label: "What were the vital signs, and when?", hint: "For example: blood pressure 120/80, pulse 72, at 3:15 PM" }],
    No: [{ key: "vitalsWhy", label: "Why were vital signs not checked?" }],
  },
};
const NURSE: GerAsk = {
  key: "nurse", label: "Was a nurse or doctor told?", options: ["Yes", "No"], told: "Nurse or doctor",
  then: { Yes: [{ key: "nurseWho", label: "Who was told, and when?" }] },
};
// 9 CSR 10-5.206: efforts to reach a guardian are written on the report.
const GUARDIAN: GerAsk = {
  key: "guardian", label: "Was the guardian or family told?", options: ["Yes", "No", "No guardian or family"], told: "Guardian or family",
  then: {
    Yes: [{ key: "guardianWho", label: "Who in the family was told, and when?" }],
    No: [{ key: "guardianWhy", label: "Why not, or what was tried?" }],
  },
};

const GER_TYPE_ASKS: Partial<Record<GerEventType, readonly GerAsk[]>> = {
  Fall: [SEEN, HURT, FALL_HEAD, VITALS, NURSE, GUARDIAN],
  Injury: [INJURY, BODY_PART, HEAD, VITALS, NURSE, GUARDIAN],
  "Medication issue": [
    {
      key: "medError", label: "What went wrong?",
      options: ["Missed dose", "Wrong medicine", "Wrong dose", "Wrong person", "Wrong time", "Caught before it was given", "Something else"],
      then: { "Something else": [{ key: "medErrorOther", label: "What went wrong, in your words?" }] },
    },
    { key: "medicine", label: "Which medicine?" },
    {
      key: "reaction", label: "Any change in how they feel or act?", options: ["Yes", "No", "Not sure"],
      then: { Yes: [{ key: "reactionWhat", label: "What changed?" }] },
    },
    NURSE,
    GUARDIAN,
  ],
  "Elopement/Wandering": [
    {
      key: "back", label: "Are they back safely?", options: ["Yes", "No"],
      then: {
        Yes: [{ key: "foundAt", label: "When and where were they found?" }],
        No: [{ key: "lastSeen", label: "When and where were they last seen?" }],
      },
    },
    HURT,
    {
      key: "police", label: "Were the police called?", options: ["Yes", "No"], told: "Police",
      then: { Yes: [{ key: "policeWho", label: "Who called them, and when?" }] },
    },
    GUARDIAN,
  ],
};

const answerOf = (details: GerTypeDetails | undefined, ask: GerAsk): string => {
  const value = (details?.[ask.key] ?? "").trim();
  return ask.options && !ask.options.includes(value) ? "" : value;
};

/** What an answer goes on to ask. */
export function gerFollowUps(ask: GerAsk, details: GerTypeDetails | undefined): readonly GerAsk[] {
  return ask.then?.[answerOf(details, ask)] ?? [];
}

/** The type's own questions, before any answer. */
export function gerAsksFor(type: GerEventType): readonly GerAsk[] {
  return GER_TYPE_ASKS[type] ?? [];
}

/** The type asks who was told, so the free list is for anyone else. */
export function gerAsksWhoWasTold(type: GerEventType): boolean {
  return gerAsksFor(type).some((ask) => ask.told);
}

/** Every question these answers bring up, each follow-up after its question. */
export function gerVisibleAsks(type: GerEventType, details: GerTypeDetails | undefined): GerAsk[] {
  return gerAsksFor(type).flatMap((ask) => [ask, ...gerFollowUps(ask, details)]);
}

export function gerUnanswered(type: GerEventType, details: GerTypeDetails | undefined): GerAsk[] {
  return gerVisibleAsks(type, details).filter((ask) => !answerOf(details, ask));
}

/** What is saved: answers to questions this report still asks. */
export function gerKeptDetails(type: GerEventType, details: GerTypeDetails | undefined): GerTypeDetails {
  return Object.fromEntries(
    gerVisibleAsks(type, details).flatMap((ask) => {
      const answer = answerOf(details, ask);
      return answer ? [[ask.key, answer]] : [];
    }),
  );
}

const isBlank = (type: GerEventType, details: GerTypeDetails | undefined) =>
  Object.keys(gerKeptDetails(type, details)).length === 0;

/**
 * Question and answer pairs for the report. Who was told is in gerToldLines.
 * Submitting needs every answer, so a blank on a filed report is a question
 * added since; on a draft or a returned report it is still to be answered.
 */
export function gerDetailRows(type: GerEventType, details: GerTypeDetails | undefined, status: GerStatus): [string, string][] {
  const asks = gerAsksFor(type);
  if (asks.length === 0) return [];
  // Filed before these questions were asked.
  if (isBlank(type, details)) return [[`${type} questions`, "Not recorded"]];
  const blank = status === "submitted" || status === "approved" ? "Not recorded" : "Not answered";
  return asks
    .filter((ask) => !ask.told)
    .flatMap((ask) => [ask, ...gerFollowUps(ask, details)])
    .map((ask) => [ask.label, answerOf(details, ask) || blank]);
}

/** "Nurse or doctor — Pat Nurse, 3:20 PM", one line for each person asked about. */
export function gerToldLines(type: GerEventType, details: GerTypeDetails | undefined): string[] {
  if (isBlank(type, details)) return [];
  return gerAsksFor(type).flatMap((ask) => {
    if (!ask.told) return [];
    const answer = answerOf(details, ask);
    const more = gerFollowUps(ask, details).map((next) => answerOf(details, next)).filter(Boolean).join(", ");
    const said = !answer ? "not answered"
      : answer === "Yes" ? more || "told"
      : answer === "No" ? `not told${more ? ` (${more})` : ""}`
      : answer.toLowerCase();
    return [`${ask.told} — ${said}`];
  });
}
