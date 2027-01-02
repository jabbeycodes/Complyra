/**
 * T791: a fall with an injury in a shift note asks for an event report. The
 * database half is supabase/tests/t791_fall_report_prompts.sql; these run the
 * demo store through the same steps and hold the two sets of word rules equal.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import { AGENCY_TIMEZONES } from "./agencyIdentity";
import { fallPromptDue, fallPromptIdOf, fallReportDraft, fallReportStartId, saysFallWithInjury, FALL_RULES } from "./fallPrompts";
import { FALL_CASES } from "./fallPrompts.cases";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { eventReportNoticeId } from "../features/notifications/notify";
import { ESIGN_CONSENT_VERSION } from "../features/signatures/signatureUtils";
import { ANSWERED_FALL } from "../testSupport/gerAnswers";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const YESTERDAY = addDaysIso(centralTodayIso(), -1);
const FALL = "She fell in the bathroom and has a bruise on her knee.";

test("each note is read as a fall with an injury, or not", () => {
  for (const [expected, note] of FALL_CASES) assert.equal(saysFallWithInjury(note), expected, note);
});

test("the database runs the same word rules and is tested on the same notes", () => {
  const migration = readFileSync("supabase/migrations/20261225180000_t791_fall_report_prompts.sql", "utf8");
  for (const [name, rule] of Object.entries(FALL_RULES)) assert.ok(migration.includes(`'${rule}'`), `${name} differs from the migration`);
  const pgtap = readFileSync("supabase/tests/t791_fall_report_prompts.sql", "utf8");
  for (const [expected, note] of FALL_CASES) assert.ok(pgtap.includes(`(${expected}, '${note.replaceAll("'", "''")}')`), `not in the database test: ${note}`);
});

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const as = (username: string) => api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
  const dsp = await as(DEMO_DSP_USERNAME);
  await api.adoptSignature({ signatureDataUrl: PNG, initialsDataUrl: PNG, consentTextVersion: ESIGN_CONSENT_VERSION, consentGiven: true });
  const program = store.db.ispPrograms.find((row) => row.status === "approved" &&
    store.db.individuals.some((person) => person.id === row.individualId && person.siteId === dsp.siteId))!;
  program.goalService ||= "Keep daily living skills.";
  // The seed's own fall report is close enough in time to answer these notes.
  store.db.gerReports = (store.db.gerReports ?? []).filter((row) => row.individualId !== program.individualId);
  const task = store.db.ispProgramTasks.find((row) => row.programId === program.id)!;
  const other = store.db.ispProgramTasks.find((row) => row.programId === program.id && row.id !== task.id)!;
  const levelId = store.db.ispScoringMethods.find((m) => m.id === (task.scoringMethodId || program.scoringMethodId))!.levels[0].id;
  const note = (summary: string, extra: { noteId?: string; noteDate?: string; comment?: string; other?: string } = {}) =>
    api.saveShiftNote({
      noteId: extra.noteId, individualId: program.individualId, programId: program.id, noteDate: extra.noteDate ?? YESTERDAY,
      shift: "Other", beginTime: "07:00", endTime: "15:00", waiverService: "Group Home", summary, timeSpentMinutes: null,
      scores: [
        ...(extra.comment ? [{ taskId: task.id, levelId, comment: extra.comment }] : []),
        ...(extra.other ? [{ taskId: other.id, levelId, comment: extra.other }] : []),
      ],
    });
  const report = async (eventType: "Fall" | "Other" = "Fall") => {
    const prompt = { individualId: program.individualId, noteDate: YESTERDAY };
    return api.createGerReport({ ...fallReportDraft(prompt, dsp.siteId!, "Test", YESTERDAY), eventType, typeDetails: ANSWERED_FALL, description: "Fell.", reporterSignature: "Test" });
  };
  const told = (kind: string) => (store.db.notifications ?? []).filter((n) => n.dedupeKey?.startsWith("fall_prompt:") && n.dedupeKey.includes(`:${kind}:`));
  const audits = (action: string) => store.db.audit.filter((row) => row.action === action).length;
  return { store, api, as, dsp, note, report, told, audits, program };
}

test("saving the note asks its author once, however often the same fall is mentioned", async () => {
  const { api, dsp, note, told, audits } = await setup();
  await note("She fell in the hallway. No injuries.");
  assert.deepEqual(await api.listFallPrompts(), []);
  const id = await note(FALL);
  const [prompt] = await api.listFallPrompts();
  assert.equal(prompt.noteId, id);
  assert.equal(Date.parse(prompt.dueAt) - Date.parse(prompt.createdAt), 24 * 3_600_000);
  assert.deepEqual(told("needed").map((n) => n.userId), [dsp.userId]);
  assert.doesNotMatch(told("needed")[0].body, /bathroom|knee/, "the notice repeats nothing from the note");
  await note(FALL + " Ice applied.", { noteId: id });
  await note("Knee still sore from the fall.");
  assert.equal((await api.listFallPrompts()).length, 1);
  assert.equal(audits("fall_prompt.same_fall"), 1);
});

test("a fall written in a task comment counts", async () => {
  const { api, note } = await setup();
  await note("Good day overall.", { comment: "Tripped on the curb and scraped her elbow" });
  assert.equal((await api.listFallPrompts()).length, 1);
});

test("only a submitted report about the fall closes it, and later mentions stay quiet", async () => {
  const { api, note, report, audits } = await setup();
  await note(FALL);
  const [prompt] = await api.listFallPrompts();
  await api.submitGerReport((await report("Other")).id);
  const draft = await report();
  assert.equal((await api.listFallPrompts()).length, 1, "a draft, or a report about something else, is not an answer");
  await api.submitGerReport(draft.id);
  assert.deepEqual(await api.listFallPrompts(), []);
  assert.equal((await api.getFallPrompt(prompt.id))?.gerReportId, draft.id);
  assert.equal(audits("fall_prompt.reported"), 1);
  await note("Bruise from the fall is fading.");
  assert.deepEqual(await api.listFallPrompts(), []);
});

test("setting it aside needs a reason, tells the managers, and survives edits", async () => {
  const { api, as, note, told, audits } = await setup();
  const id = await note(FALL);
  const [prompt] = await api.listFallPrompts();
  await assert.rejects(() => api.dismissFallPrompt(prompt.id, "  "), /Say why no event report is needed/);
  await api.dismissFallPrompt(prompt.id, "Old bruise, no fall today");
  assert.ok(told("dismissed").length > 0);
  assert.equal(audits("fall_prompt.dismissed"), 1);
  await assert.rejects(() => api.dismissFallPrompt(prompt.id, "Again"), /already closed/);
  await note(FALL + " Ice applied.", { noteId: id });
  assert.deepEqual(await api.listFallPrompts(), []);
  await note("Quiet shift.", { noteId: id });
  await note("She fell on the stairs and broke her wrist.", { noteId: id });
  assert.equal((await api.listFallPrompts()).length, 1, "new wording about a fall asks again");
  await as(DEMO_ADMIN_USERNAME);
  assert.match((await api.getFallPrompt(prompt.id))!.dismissReason, /Old bruise/);
});

test("after a dismissal, a task comment that newly says a fall asks again, and only then", async () => {
  const { store, api, dsp, note, told } = await setup();
  const id = await note(FALL);
  const [first] = await api.listFallPrompts();
  await api.dismissFallPrompt(first.id, "Old bruise, no fall today");
  const save = async (summary: string, comments: { comment?: string; other?: string }) => {
    await note(summary, { noteId: id, ...comments });
    return api.listFallPrompts();
  };
  assert.deepEqual(await save(FALL, { comment: "Walked to the mailbox" }), []);
  const [second, ...rest] = await save(FALL, { comment: "Tripped on the curb and scraped her elbow" });
  assert.ok(second && second.id !== first.id, "a new reminder; the first answer is kept");
  assert.deepEqual(rest, []);
  assert.deepEqual(told("needed").map((n) => n.userId), [dsp.userId, dsp.userId]);
  const both = { comment: "Tripped on the curb and scraped her elbow", other: "Slipped in the hall and hurt her hip" };
  assert.equal((await save(FALL, both)).length, 1, "nothing asks twice while one is open");
  await assert.rejects(() => api.dismissFallPrompt(second.id, " "), /Say why no event report is needed/);
  await api.dismissFallPrompt(second.id, "Same old bruise");
  assert.deepEqual(await save(FALL + " Ice applied.", { ...both, comment: "Tripped on the curb, scraped her elbow, cleaned it" }), [], "rewording is not news");
  assert.deepEqual(await save("Quiet shift.", { other: both.other }), []);
  assert.deepEqual(await save("Quiet shift.", { comment: "Walked well", other: both.other }), []);
  assert.equal((await save("Quiet shift.", { ...both, comment: "She fell off the porch and broke her wrist" })).length, 1);
  assert.equal(store.db.fallPrompts!.length, 3);
});

test("a comment about a fall already being asked about does not ask twice", async () => {
  const { api, note } = await setup();
  const id = await note(FALL);
  await api.dismissFallPrompt((await api.listFallPrompts())[0].id, "Old bruise");
  const later = await note("She fell on the ramp and cut her lip.");
  await note(FALL, { noteId: id, comment: "Fell on the ramp and cut her lip" });
  assert.deepEqual((await api.listFallPrompts()).map((p) => p.noteId), [later]);
});

test("the due time is on the agency's clock, and any zone but Central is named", async () => {
  const at = "2026-12-26T14:05:00Z";
  assert.equal(fallPromptDue(at, "America/Denver"), "Dec 26, 7:05 AM Mountain time");
  assert.equal(fallPromptDue("2026-07-01T14:05:00Z", "America/Phoenix"), "Jul 1, 7:05 AM Arizona time");
  for (const zone of ["America/Chicago", "", null, undefined, "Not/AZone"]) assert.equal(fallPromptDue(at, zone), "Dec 26, 8:05 AM", String(zone));
  const migration = readFileSync("supabase/migrations/20261226100000_t791_fall_prompt_followups.sql", "utf8");
  for (const { value, label } of AGENCY_TIMEZONES) assert.ok(migration.includes(`when '${value}' then '${value === "America/Chicago" ? "" : ` ${label}`}'`), label);
  const { store, api, note, told, program } = await setup();
  store.db.agencies.find((a) => a.id === program.agencyId)!.timezone = "America/Denver";
  await note(FALL);
  const [prompt] = await api.listFallPrompts();
  assert.ok(told("needed")[0].body.includes(`by ${fallPromptDue(prompt.dueAt, "America/Denver")}, or say why`), told("needed")[0].body);
});

test("ignored past its time, the managers are told once each", async () => {
  const { store, api, as, dsp, note, told } = await setup();
  await note(FALL);
  const otherHome = await as(DEMO_HM_USERNAME);
  assert.deepEqual(await api.listFallPrompts(), [], "another home's manager does not see it");
  const admin = await as(DEMO_ADMIN_USERNAME);
  assert.equal((await api.listFallPrompts()).length, 1);
  assert.equal(told("overdue").length, 0);
  store.db.fallPrompts![0].dueAt = new Date(Date.now() - 1000).toISOString();
  await api.listFallPrompts();
  await api.listFallPrompts();
  const people = told("overdue").map((n) => n.userId);
  assert.equal(new Set(people).size, people.length);
  assert.ok(!people.includes(otherHome.userId));
  for (const userId of [admin.userId, dsp.userId]) assert.ok(people.includes(userId));
  const hrId = store.db.memberships.find((m) => (m.roleKey ?? m.role) === "hr")!.userId;
  const hr = await as(store.db.profiles.find((p) => p.id === hrId)!.username);
  assert.ok(!people.includes(hr.userId));
  assert.deepEqual(await api.listFallPrompts(), [], "HR does not see it");
});

test("the notice opens the form for that fall; other notices are unchanged", () => {
  const row = (entity_type: string | null) => ({ type: "incident.followup", entity_type, entity_id: "x1" });
  assert.equal(eventReportNoticeId(row("fall_prompt")), fallReportStartId("x1"));
  assert.equal(fallPromptIdOf(fallReportStartId("x1")), "x1");
  assert.equal(eventReportNoticeId(row("ger_report")), "x1");
  assert.equal(eventReportNoticeId(row("shift_note")), null);
  assert.equal(fallPromptIdOf("x1"), null);
});

function hosted(result: { data: unknown; error: { code?: string; message: string } | null }, calls: unknown[] = []) {
  const query: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok) };
  for (const step of ["select", "eq", "order"]) query[step] = () => query;
  const api = new HostedApi({ from: () => query, rpc: async (...args: unknown[]) => { calls.push(args); return result; } } as unknown as SupabaseClient);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => ({ agencyId: "a" }) as SessionUser;
  return api;
}

test("hosted: a missing table is quiet, any other failure is not, and the reason goes to the database", async () => {
  assert.deepEqual(await hosted({ data: null, error: { code: "PGRST205", message: "no table" } }).listFallPrompts(), []);
  await assert.rejects(() => hosted({ data: null, error: { code: "500", message: "offline" } }).listFallPrompts());
  const [prompt] = await hosted({ data: [{ id: "f1", individual_id: "p", status: "open", note_date: "2026-12-10", due_at: "2026-12-11T00:00:00Z" }], error: null }).listFallPrompts();
  assert.equal(prompt.individualId, "p");
  const calls: unknown[] = [];
  await hosted({ data: null, error: null }, calls).dismissFallPrompt("f1", "Not a fall");
  assert.deepEqual(calls, [["dismiss_fall_prompt", { p_prompt_id: "f1", p_reason: "Not a fall" }]]);
  await assert.rejects(() => hosted({ data: null, error: { message: "Say why no event report is needed." } }).dismissFallPrompt("f1", ""), /Say why/);
});
