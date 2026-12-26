/**
 * T791: a shift note that says someone fell and was hurt asks for an event
 * report (GER).
 *
 * The database is the authority: a trigger on shift_notes reads the note and
 * opens one prompt, a trigger on ger_reports closes it, and the event sweep
 * escalates it (supabase/migrations/20261225180000_t791_fall_report_prompts.sql and
 * 20261226100000_t791_fall_prompt_followups.sql).
 * This module is the demo store's copy of those rules plus what the screens
 * say. The word rules below are the same strings the migration runs;
 * fallPrompts.test.ts fails if one side changes alone.
 *
 * The reader is deliberately generous. A wrong prompt costs one tap and a
 * reason; a missed one leaves an injury unreported.
 */
import { zoneSuffix } from "./appointmentSafeguards";
import { DEFAULT_APPOINTMENT_TIMEZONE } from "./appointments";
import { addDaysIso } from "./menuRecords";
import type { GerReport, GerReportDraft } from "./ger";

const FALLS = "fell|fall|falls|falling|fallen";
const NOT = "no|not|never|without|denies|denied|deny|didnt|doesnt|dont|hasnt|havent|hadnt|wasnt|isnt|0|zero";
const FILLER =
  "a|an|any|the|her|his|their|of|or|to|had|have|has|having|been|be|get|got|getting|new|recent|further|more|other|additional|apparent|visible|obvious|noted|known|actual|actually|experience|experienced|sign|signs|report|reports|reported|complaint|complaints|complain|complained|appear|appeared|seem|seemed|need|needed|go|went|taken|serious";
const HURT =
  "injury|injuries|injured|hurt|hurts|bruise|bruises|bruised|bruising|cut|cuts|bleeding|bled|bloody|scrape|scrapes|scraped|scratch|scratches|scratched|abrasion|abrasions|laceration|lacerations|gash|swelling|swollen|swelled|fracture|fractures|fractured|broken|sprain|sprained|dislocated|wound|wounds|concussion|bump|bumped|knot|pain|painful|sore|soreness|aching|limping|limp|stitches|unconscious|er|hospital|ambulance|911|urgent care|emergency room|(?:hit|struck|banged|broke|twisted|skinned) (?:her |his |their |the )?(?:head|face|chin|nose|mouth|tooth|teeth|arm|elbow|wrist|hand|finger|shoulder|back|hip|leg|knee|knees|ankle|foot|toe|rib|ribs)";

/** Portable to JavaScript and PostgreSQL: words are single-spaced, so no \b. */
export const FALL_RULES = {
  /** Uses of the word that are not somebody falling. */
  notAFall:
    ` (?:(?:${FALLS}) (?:back )?(?:asleep|behind|short|through|apart|ill|sick|in love)|falls? (?:risk|risks|prevention|precaution|precautions|protocol|mat|mats|alarm|assessment|plan|season|festival|leaves|colors|weather|decorations|party|theme|themed|craft|crafts)|(?:risk|risks|fear|history|chance) (?:of|for) (?:a )?(?:falls|fall|falling)|(?:almost|nearly|near) (?:${FALLS})|(?:prevent|preventing|avoid|avoiding) (?:a |any )?(?:falls|fall|falling)|slips? (?:, )?trips? (?:, )?(?:or|and) falls?)(?= )`,
  noFall: ` (?:${NOT})(?: (?:${FILLER}|injury|injuries))*(?: (?:${FALLS}))(?= )`,
  fall:
    ` (?:${FALLS}|slipped|tripped|collapsed|slid (?:off|onto|to|out)|found (?:her |him |them )?(?:lying |laying |sitting )?on (?:the |her |his |their )?(?:floor|ground)|lost (?:her |his |their )?(?:balance|footing))(?= )`,
  noInjury: ` (?:${NOT})(?: (?:${FILLER}))*(?: (?:${HURT}))(?: (?:or|nor)(?: (?:${FILLER}))*(?: (?:${HURT})))*(?= )`,
  injury: ` (?:${HURT})(?= )`,
} as const;

/** Lower case, single-spaced words; sentence ends and commas stay as tokens. */
export function fallWords(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[.!?;:\r\n]+/g, " . ")
    .replace(/[,()–—-]+/g, " , ")
    .replace(/[^a-z0-9.,]+/g, " ")
    .trim()} `;
}

export function saysFallWithInjury(text: string): boolean {
  const words = fallWords(text);
  const strip = (from: string, rule: string) => from.replace(new RegExp(rule, "g"), " ,");
  return (
    new RegExp(FALL_RULES.fall).test(strip(strip(words, FALL_RULES.notAFall), FALL_RULES.noFall)) &&
    new RegExp(FALL_RULES.injury).test(strip(words, FALL_RULES.noInjury))
  );
}

/**
 * The parts of a note that say a fall with an injury: "summary", a task's id
 * for its comment, and "note" when it only shows with all of them together.
 * private.note_fall_parts is the database's copy.
 */
export function noteFallParts(summary: string, scores: ReadonlyArray<{ taskId: string; comment: string }>): string[] {
  const said = new Map([["note", [summary, ...scores.map((s) => s.comment)].join("\n")], ["summary", summary]]);
  for (const { taskId, comment } of scores) said.set(taskId, `${said.get(taskId) ?? ""}\n${comment}`);
  return [...said].filter(([, text]) => saysFallWithInjury(text)).map(([part]) => part);
}

/** Report types that answer the prompt. */
export const FALL_REPORT_TYPES: readonly string[] = ["Fall", "Injury", "ER/Hospital visit"];
export const FALL_DISMISS_REASON_MAX = 500;
export const FALL_DISMISS_NEEDS_REASON = "Say why no event report is needed.";

export interface FallPrompt {
  id: string;
  agencyId: string;
  individualId: string;
  noteId: string;
  noteDate: string;
  authorUserId: string | null;
  authorName: string;
  status: "open" | "reported" | "dismissed";
  /** After this the managers are told. The agency's own High-severity hours. */
  dueAt: string;
  gerReportId: string | null;
  dismissedByName: string;
  dismissReason: string;
  createdAt: string;
  /** Demo store: the note's fallParts when this was set aside. */
  saidWhenDismissed?: string[];
}

export function fallPromptFromRow(row: Record<string, unknown>): FallPrompt {
  const text = (key: string) => (row[key] as string | null) ?? "";
  return {
    id: text("id"),
    agencyId: text("agency_id"),
    individualId: text("individual_id"),
    noteId: text("note_id"),
    noteDate: text("note_date"),
    authorUserId: (row.author_user_id as string | null) ?? null,
    authorName: text("author_name"),
    status: row.status as FallPrompt["status"],
    dueAt: text("due_at"),
    gerReportId: (row.ger_report_id as string | null) ?? null,
    dismissedByName: text("dismissed_by_name"),
    dismissReason: text("dismiss_reason"),
    createdAt: text("created_at"),
  };
}

/** Within a day either side: a night shift's note and its fall can differ by one. */
export function sameFallDay(a: string, b: string): boolean {
  return a.slice(0, 10) >= addDaysIso(b.slice(0, 10), -1) && a.slice(0, 10) <= addDaysIso(b.slice(0, 10), 1);
}

/** Does this submitted report answer a note of this date about this person? */
export function reportCoversFall(
  report: Pick<GerReport, "status" | "eventType" | "eventDate" | "individualId" | "linkedIndividualIds">,
  individualId: string,
  noteDate: string,
): boolean {
  return (
    report.status !== "draft" &&
    FALL_REPORT_TYPES.includes(report.eventType) &&
    (report.individualId === individualId || report.linkedIndividualIds.includes(individualId)) &&
    sameFallDay(report.eventDate, noteDate)
  );
}

/**
 * "Dec 26, 7:05 AM Mountain time": when the report is due, on the agency's own
 * clock (agencies.timezone). None set, or one that is not a time zone,
 * reads Central. Same words as private.agency_clock_time.
 */
export function fallPromptDue(iso: string, agencyTimezone: string | null | undefined): string {
  const at = (timeZone: string) =>
    new Date(iso).toLocaleString("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const zone = agencyTimezone || DEFAULT_APPOINTMENT_TIMEZONE;
  try {
    return at(zone) + zoneSuffix(zone);
  } catch {
    return at(DEFAULT_APPOINTMENT_TIMEZONE);
  }
}

export function fallPromptOverdue(prompt: Pick<FallPrompt, "status" | "dueAt">, now = new Date()): boolean {
  return prompt.status === "open" && Date.parse(prompt.dueAt) < now.getTime();
}

/** The author, or a manager who works event reports. The database checks the same. */
export function canDismissFallPrompt(
  prompt: Pick<FallPrompt, "authorUserId">,
  session: { userId: string; permissions: Record<string, boolean | undefined> },
): boolean {
  return prompt.authorUserId === session.userId || session.permissions["ger.resolve"] === true;
}

/**
 * The address segment that opens a new report started from a prompt
 * (`#/event-reports/fall-<prompt id>`), so a notice and a button share one
 * page with the reports themselves.
 */
export const fallReportStartId = (promptId: string) => `fall-${promptId}`;
export const fallPromptIdOf = (reportId: string) => (reportId.startsWith("fall-") ? reportId.slice(5) : null);

/**
 * What the form starts with. It repeats no wording from the note: the reporter
 * writes and signs their own account, and picks the severity they saw.
 */
export function fallReportDraft(
  prompt: Pick<FallPrompt, "individualId" | "noteDate">,
  siteId: string,
  reporterName: string,
  todayIso: string,
): GerReportDraft {
  return {
    siteId,
    individualId: prompt.individualId,
    linkedIndividualIds: [],
    eventDate: prompt.noteDate.slice(0, 10),
    eventTime: "",
    location: "",
    eventType: "Fall",
    severity: "Moderate",
    description: "",
    immediateActions: "",
    notificationsMade: [],
    witnesses: "",
    reporterName,
    reporterSignature: "",
    reporterDate: todayIso,
  };
}
