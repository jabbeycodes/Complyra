/**
 * ACTIVITY-LOG CORRECTNESS bundle — data layer.
 *
 * T147 / F-ISP-2: Activity search for "isp configuration" returned 0 matches
 *   although isp.configuration_* entries were on the page. The page shows the
 *   action as words ("isp configuration_edited") while search matched the
 *   whole phrase against the raw dotted action. Search now matches by words.
 * T149 / F-ISP-4: the Manage access dialog's permission history reads the
 *   person's grant / revoke entries from the same Activity reader.
 * #443 retest nit: an edited task's entry names its previous title, from both
 *   editor paths, so a search for the OLD name finds the edit.
 *
 * Run: node --import tsx --test src/data/activityLogCorrectness.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import type { SessionUser } from "./types";
import type { ConfigTaskInput } from "./ispConfiguration";
import {
  PERMISSION_CHANGE_ACTIONS,
  activityMatchesTerms,
  activitySearchTerms,
} from "./activityQuery";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

function task(title: string): ConfigTaskInput {
  return {
    section: "outcome",
    groupTitle: "Daily living",
    title,
    instructions: "",
    scaleKey: "yes_no_refused",
    frequency: "daily",
    measureTarget: "",
    checkSchedule: "",
    sourceItemId: null,
  };
}

async function signedIn(roleKey: string) {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const row = s.db.memberships.find(
    (m) => m.agencyId === individual.agencyId && (m.roleKey ?? m.role) === roleKey,
  )!;
  const username = s.db.profiles.find((p) => p.id === row.userId)!.username;
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  const session = (await api.getSession())!;
  return { s, api, individual, session };
}

/** A PM with an ISP data configuration draft (writes isp.configuration_* entries). */
async function configuration() {
  const ctx = await signedIn("program_manager");
  const upload = await ctx.api.registerDocumentUpload({
    individualId: ctx.individual.id,
    siteId: ctx.individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-2026.pdf",
  });
  await ctx.api.simulatePcspExtraction(upload.id);
  const draftId = await ctx.api.openIspConfigurationDraft(upload.id);
  await ctx.api.saveIspConfigurationTasks(draftId, [task("Brush teeth"), task("Take evening walk")]);
  return { ...ctx, upload, draftId };
}

// ── T147: search by words ──────────────────────────────────────────────

test("T147: search terms are the typed words; punctuation only separates them", () => {
  assert.deepEqual(activitySearchTerms("ISP configuration"), ["isp", "configuration"]);
  assert.deepEqual(activitySearchTerms("  isp.configuration_edited "), ["isp", "configuration", "edited"]);
  assert.deepEqual(activitySearchTerms('"Take evening walk (20 min)"'), ["take", "evening", "walk", "20", "min"]);
  assert.deepEqual(activitySearchTerms("%_,()"), [], "no wildcard or filter syntax survives");
  const entry = {
    action: "isp.configuration_edited",
    detail: 'Rachel Donovan saved 2 task(s) in the draft ISP data "QA443".',
  };
  assert.ok(activityMatchesTerms(entry, activitySearchTerms("isp configuration")));
  assert.ok(!activityMatchesTerms(entry, activitySearchTerms("isp discarded")), "every word must match");
});

test('T147: local Activity search for "isp configuration" finds the isp.configuration entries shown on the page', async () => {
  const { api, session } = await configuration();
  const latest = (await api.loadWorkspace(session)).activity;
  const shown = latest.filter((a) => a.text.startsWith("ISP configuration"));
  assert.ok(shown.length >= 2, "the unfiltered page shows isp configuration entries");

  const hits = await api.searchActivity(session, "isp configuration");
  assert.ok(hits.length > 0, '"isp configuration" finds entries (was 0)');
  for (const a of shown) assert.ok(hits.some((h) => h.id === a.id), `search finds "${a.text}"`);
  assert.ok(hits.every((h) => /isp/i.test(h.text + h.detail) && /configuration/i.test(h.text + h.detail)));
  // Case and punctuation don't matter.
  assert.equal((await api.searchActivity(session, "ISP  Configuration")).length, hits.length);
  assert.equal((await api.searchActivity(session, "isp.configuration")).length, hits.length);
});

// ── Hosted fake: a PostgREST-ish builder with real ilike semantics ───────

type Row = Record<string, unknown>;

function likeToRegExp(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\" && i + 1 < pattern.length) out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    else if (c === "%") out += "[\\s\\S]*";
    else if (c === "_") out += "[\\s\\S]";
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

function fakeClient(rows: Row[], calls: string[]) {
  return {
    // T535: the search's name check (activity_search_names_person). These
    // terms name no person, so no withheld-entry exclusion is added.
    rpc: () => Promise.resolve({ data: false, error: null }),
    from: (table: string) => {
      assert.equal(table, "audit_events");
      let out = [...rows];
      let limit: number | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, v: unknown) => { calls.push(`eq(${col})`); out = out.filter((r) => r[col] === v); return b; },
        in: (col: string, vs: unknown[]) => { calls.push(`in(${col})`); out = out.filter((r) => vs.includes(r[col])); return b; },
        ilike: (col: string, p: string) => {
          calls.push(`ilike(${col},${p})`);
          const re = likeToRegExp(p);
          out = out.filter((r) => re.test(String(r[col] ?? "")));
          return b;
        },
        or: (expr: string) => {
          calls.push(`or(${expr})`);
          const clauses = expr.split(",").map((c) => {
            const [col, op, ...rest] = c.split(".");
            assert.equal(op, "ilike");
            return { col, re: likeToRegExp(rest.join(".")) };
          });
          out = out.filter((r) => clauses.some(({ col, re }) => re.test(String(r[col] ?? ""))));
          return b;
        },
        order: () => b,
        limit: (n: number) => { limit = n; return b; },
        then: (resolve: (v: unknown) => void) => {
          const sorted = [...out].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
          resolve({ data: limit === null ? sorted : sorted.slice(0, limit), error: null });
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

const AGENCY = "agency-1";
const ADMIN = "user-admin";
const STAFF = "user-staff";

function hostedSession(): SessionUser {
  return {
    userId: ADMIN, email: "a@example.invalid", username: "admin", fullName: "Rachel Donovan", jobTitle: "Admin",
    role: "administrator", roleKey: "administrator", agencyId: AGENCY, agencyName: "Northstar", agencyCode: "NS",
    siteId: null, mustChangePassword: false, expiresOn: null, permissions: { "audit.read": true },
    platformAdmin: false, agencyStatus: "active",
  } as unknown as SessionUser;
}

function auditRow(id: string, minute: number, action: string, detail: string, extra: Row = {}): Row {
  return {
    id, agency_id: AGENCY, actor_id: ADMIN, action, detail, target_type: "isp_program", target_id: "prog-1",
    created_at: new Date(Date.parse("2026-12-10T01:00:00Z") + minute * 60_000).toISOString(), ...extra,
  };
}

/** The hosted rows from the partner-QA retest (detail text verbatim). */
const HOSTED_ROWS: Row[] = [
  auditRow("e1", 30, "isp.configuration_opened", 'Rachel Donovan started ISP data for Walter Jennings from "typed-plan.pdf".'),
  auditRow("e2", 32, "isp.configuration_edited", 'Rachel Donovan saved 2 task(s) in the draft ISP data "QA443 ISP data — typed-plan.pdf".'),
  auditRow("e3", 49, "isp.configuration_discarded", "Rachel Donovan discarded the draft configuration of the ISP data for Walter Jennings: QA443 retest complete."),
  auditRow("e4", 49, "isp.program_discarded", 'Rachel Donovan discarded the draft ISP program "QA443 ISP data — typed-plan.pdf (no-op test)" for Walter Jennings with its ISP data configuration: QA443 retest'),
  auditRow("e5", 50, "timecard.approved", "Rachel Donovan approved a timecard.", { target_type: "timecard" }),
  auditRow("g1", 51, "access.permission_granted", 'Rachel Donovan granted Sam Staff the permission "Review PCSPs".', { target_type: "profile", target_id: STAFF }),
  auditRow("g2", 52, "access.permission_revoked", 'Rachel Donovan revoked the permission "Review PCSPs" from Sam Staff.', { target_type: "profile", target_id: STAFF }),
  auditRow("g3", 53, "access.permission_granted", 'Rachel Donovan granted Other Person the permission "Review PCSPs".', { target_type: "profile", target_id: "user-other" }),
];

test('T147: hosted Activity search for "isp configuration" matches by words (one AND-ed filter per word)', async () => {
  const calls: string[] = [];
  const api = new HostedApi(fakeClient(HOSTED_ROWS, calls));
  const hits = await api.searchActivity(hostedSession(), "isp configuration");
  assert.deepEqual(hits.map((h) => h.id).sort(), ["e1", "e2", "e3", "e4"],
    "every isp.configuration_* entry (and the discard that names the configuration) is found");
  assert.ok(!calls.some((c) => c.includes("isp configuration")), "the phrase is never matched verbatim");
  assert.deepEqual(calls.filter((c) => c.startsWith("or(")), [
    "or(action.ilike.%isp%,detail.ilike.%isp%)",
    "or(action.ilike.%configuration%,detail.ilike.%configuration%)",
  ]);
  assert.deepEqual((await api.searchActivity(hostedSession(), "%_")), [], "no words, no query");
});

test("T148/T149: hosted listActivity is the one reader — latest entries, or one person's permission changes", async () => {
  const api = new HostedApi(fakeClient(HOSTED_ROWS, []));
  const latest = await api.listActivity(hostedSession());
  assert.equal(latest[0].id, "g3", "newest first");
  assert.equal(latest.length, HOSTED_ROWS.length);
  const history = await api.listActivity(hostedSession(), {
    actions: PERMISSION_CHANGE_ACTIONS, targetType: "profile", targetId: STAFF, limit: 20,
  });
  assert.deepEqual(history.map((h) => h.id), ["g2", "g1"], "only this person's grant / revoke entries");
});

// ── T149: local permission history ─────────────────────────────────────

test("T149: a permission grant and revoke appear in that person's permission history (same Activity source)", async () => {
  const { s, api, session } = await signedIn("administrator");
  const staff = s.db.memberships.find((m) => m.agencyId === session.agencyId && (m.roleKey ?? m.role) === "dsp")!;
  const other = s.db.memberships.find(
    (m) => m.agencyId === session.agencyId && (m.roleKey ?? m.role) === "dsp" && m.userId !== staff.userId,
  );
  const query = { actions: PERMISSION_CHANGE_ACTIONS, targetType: "profile", targetId: staff.userId };
  assert.deepEqual(await api.listActivity(session, query), [], "no history before any change");

  await api.setPipelinePermissionGrant(staff.userId, "documents.review", true);
  await api.setPipelinePermissionGrant(staff.userId, "documents.review", false);
  if (other) await api.setPipelinePermissionGrant(other.userId, "documents.review", true);

  const history = await api.listActivity(session, query);
  assert.deepEqual(history.map((h) => h.text), ["Permission revoked", "Permission granted"]);
  assert.match(history[0].detail, /revoked the permission/);
  assert.match(history[1].detail, /granted .* the permission/);
  // The same entries are what the Activity log itself shows.
  const latest = await api.listActivity(session);
  for (const h of history) assert.ok(latest.some((a) => a.id === h.id));
});

// ── #443 retest nit: previous title on edited entries ─────────────────

test("#443 nit: a renamed task's edit entry is findable by its OLD name, from both editor paths, with the same sentence", async () => {
  // Configuration editor (#443 path).
  const conf = await configuration();
  const view = await conf.api.getIspConfiguration(conf.upload.id);
  const tasks = [...view!.program.tasks].sort((a, b) => a.sortOrder - b.sortOrder).map((t) => ({
    ...task(t.title), id: t.id, groupTitle: t.groupTitle ?? "", frequency: t.frequency ?? "daily",
    section: t.section ?? "outcome",
  }));
  let mark = conf.s.db.audit.length;
  await conf.api.saveIspConfigurationTasks(conf.draftId, tasks.map((t) =>
    t.title === "Take evening walk" ? { ...t, title: "Evening stroll" } : t));
  const confEntry = conf.s.db.audit.slice(0, conf.s.db.audit.length - mark)
    .find((e) => e.action === "isp.program_task_edited")!;
  assert.ok(confEntry, "the configuration path logged the edit");
  assert.match(confEntry.detail, /edited the task "Evening stroll" \(previously "Take evening walk"\) in the draft ISP program/);
  assert.equal(confEntry.metadata?.title_before, "Take evening walk");
  const confHits = await conf.api.searchActivity(conf.session, "Take evening walk");
  assert.ok(confHits.some((h) => h.id === confEntry.id), "search by the OLD name finds the configuration edit");

  // Card editor (#441 path) on an identical program.
  const card = await configuration();
  const cardTasks = card.s.db.ispProgramTasks
    .filter((t) => t.programId === card.draftId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t) => ({ id: t.id, title: t.title === "Take evening walk" ? "Evening stroll" : t.title, instructions: t.instructions }));
  mark = card.s.db.audit.length;
  await card.api.saveIspProgramTasks(card.draftId, cardTasks);
  const cardEntry = card.s.db.audit.slice(0, card.s.db.audit.length - mark)
    .find((e) => e.action === "isp.program_task_edited")!;
  assert.equal(cardEntry.metadata?.title_before, "Take evening walk");
  const cardHits = await card.api.searchActivity(card.session, "Take evening walk");
  assert.ok(cardHits.some((h) => h.id === cardEntry.id), "search by the OLD name finds the card edit");

  assert.equal(confEntry.detail, cardEntry.detail, "both editors write the same sentence");
});

test("#443 nit: an edit that keeps the title keeps the plain sentence (no 'previously')", async () => {
  const card = await configuration();
  const cardTasks = card.s.db.ispProgramTasks
    .filter((t) => t.programId === card.draftId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t) => ({ id: t.id, title: t.title, instructions: t.title === "Brush teeth" ? "Two minutes" : t.instructions }));
  const mark = card.s.db.audit.length;
  await card.api.saveIspProgramTasks(card.draftId, cardTasks);
  const entry = card.s.db.audit.slice(0, card.s.db.audit.length - mark)
    .find((e) => e.action === "isp.program_task_edited")!;
  assert.match(entry.detail, /edited the task "Brush teeth" in the draft ISP program/);
  assert.ok(!entry.detail.includes("previously"));
});

// ── T810: event codes read as plain words, and those words are searchable ──

test("T810: hosted entries show plain titles, never the stored event code", async () => {
  const rows = [
    auditRow("a", 1, "candidate.create_candidate", "x"),
    auditRow("b", 2, "medication_order.script_missing_flagged", "x"),
    auditRow("c", 3, "ger.submitted", "x"),
    auditRow("d", 4, "open_shift.posted", "x"),
    auditRow("e", 5, "a_new_thing.not_mapped_yet", "x"),
  ];
  const shown = await new HostedApi(fakeClient(rows, [])).listActivity(hostedSession());
  assert.deepEqual(shown.map((a) => a.text), [
    "A new thing not mapped yet",
    "Open shift posted",
    "Event report submitted",
    "Medication order missing its prescription",
    "Candidate added",
  ]);
});

test("T810: every title a reader sees finds its entry, hosted and through the shared matcher", async () => {
  const rows = [
    auditRow("a", 1, "candidate.create_candidate", "x"),
    auditRow("b", 2, "medication_order.script_missing_flagged", "x"),
    auditRow("c", 3, "ger.submitted", "x"),
    auditRow("d", 4, "timeclock.clock_in", "x"),
    auditRow("e", 5, "timecard.approved", "x"),
  ];
  const api = new HostedApi(fakeClient(rows, []));
  for (const shown of await api.listActivity(hostedSession())) {
    const hits = await api.searchActivity(hostedSession(), shown.text);
    assert.deepEqual(hits.map((h) => h.id), [shown.id], `"${shown.text}" finds its entry`);
    const row = rows.find((r) => r.id === shown.id)!;
    assert.ok(activityMatchesTerms({ action: String(row.action), detail: "x" }, activitySearchTerms(shown.text)));
  }
  // The stored code still finds it, for anyone who knows it.
  assert.deepEqual((await api.searchActivity(hostedSession(), "ger submitted")).map((h) => h.id), ["c"]);
});
