/**
 * Cluster I re-check (Dec 20) — T549–T555, data layer.
 *
 *  T549 one true on-hand explanation; a plain note when doses since the
 *       count were never charted (the "frozen" figure must not mislead).
 *  T550 the reorder threshold reads in one unit (days for scheduled meds,
 *       pills for PRN) on the status line and the threshold field.
 *  T551 answered/total; homes with a house manager; PM phone Checklists door.
 *  T552 every checklist row has a real due moment and state — never a dash.
 *  T554 the supply summary never says "all 0 medications stocked".
 *  T555 health-log create, edit and void all land in Activity.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/clusterI.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MED_ON_HAND_EXPLANATION,
  reorderThresholdFieldLabel,
  reorderThresholdText,
  summarizeMedSupply,
  unchartedDosesNote,
  unchartedDosesSinceCount,
} from "./medInventory";
import { centralWallTimeMs } from "../features/mobile/medcount";
import {
  checklistAnswerText,
  checklistAnsweredCount,
  checklistAnsweredLabel,
  checklistDeadlineMs,
  checklistDueLabel,
  checklistDueState,
  homesWithHouseManager,
} from "./hmChecklist";
import { checklistsTilePage, mobileTiles } from "../features/mobile/tiles";
import { HEALTH_TRACK_ACTIVITY_ACTIONS, healthTrackActivityDetail } from "./healthTrack";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import { DEMO_PASSWORD, type MedDoseMark, type MedInventoryView } from "./types";
import { HostedApi } from "./hostedApi";

// ───────────────────────── T549 — one explanation ─────────────────────────

test("T549: the on-hand explanation is Given-based and never claims a calendar drop", () => {
  assert.match(MED_ON_HAND_EXPLANATION, /charted Given/);
  assert.match(MED_ON_HAND_EXPLANATION, /does not go down by itself/);
  assert.doesNotMatch(MED_ON_HAND_EXPLANATION, /each calendar day|pills-per-day/);
  // Every surface that shows the figure renders the shared sentence; the
  // board's old contradictory copy is gone.
  const board = readFileSync("src/features/IndividualChart.tsx", "utf8");
  const card = readFileSync("src/features/medInventory/MedInventoryCard.tsx", "utf8");
  assert.ok(board.includes("{MED_ON_HAND_EXPLANATION}"), "board renders the shared explanation");
  assert.ok(card.includes("{MED_ON_HAND_EXPLANATION}"), "forecast card renders the shared explanation");
  assert.doesNotMatch(board, /drop by pills-per-day each calendar day/);
  const page = readFileSync("src/features/medInventory/MedInventoryPage.tsx", "utf8");
  assert.doesNotMatch(page, /Projected pills on hand/);
});

function view(overrides: Partial<MedInventoryView> = {}): MedInventoryView {
  return {
    id: "inv-1",
    agencyId: "a1",
    individualId: "p1",
    medicationId: "m1",
    medicationName: "Test med",
    prescriptionFileId: null,
    strength: "10 mg",
    kind: "scheduled",
    dosesPerDay: 2,
    doseTimes: ["08:00", "20:00"],
    firstDoseDate: null,
    firstDoseTime: null,
    quantityOnDelivery: 30,
    deliveredOn: "2026-12-06",
    lastCountedOn: "2026-12-06",
    lowThresholdDays: 7,
    reorderAcknowledgedOn: null,
    updatedAt: null,
    currentCount: 30,
    daysRemaining: 15,
    reorderPointPills: 14,
    status: "ok",
    alertActive: false,
    prnDosesSinceDelivery: 0,
    deliveries: [
      {
        id: "d1",
        countedOn: "2026-12-06",
        // Counted at 9:00 AM Central — the 08:00 dose that day was before it.
        countedAt: new Date(centralWallTimeMs("2026-12-06", "09:00")).toISOString(),
        remainingPills: 30,
        pillsPerDay: 2,
        recordedBy: "u1",
        recordedByName: "House manager",
        expectedPills: null,
        varianceReason: null,
      },
    ],
    doseExceptions: [],
    ...overrides,
  } as MedInventoryView;
}

function mark(date: string, time: string, status: MedDoseMark["status"]): MedDoseMark {
  return {
    id: `${date}-${time}`,
    agencyId: "a1",
    individualId: "p1",
    medicationId: "m1",
    doseDate: date,
    doseTime: time,
    status,
    markedBy: "u2",
    markedByName: "DSP",
    markedAt: `${date}T12:00:00.000Z`,
  };
}

test("T549: doses since the count with no MAR mark are counted, charted ones are not", () => {
  const now = centralWallTimeMs("2026-12-08", "21:00");
  const marks = [
    mark("2026-12-06", "20:00", "given"),
    mark("2026-12-07", "08:00", "missed"), // charted (not Given) — not uncharted
  ];
  // Uncharted: Dec 7 20:00, Dec 8 08:00, Dec 8 20:00.
  assert.equal(unchartedDosesSinceCount(view(), marks, "2026-12-08", now), 3);
  // Before the evening dose is due, it is not counted yet.
  const morning = centralWallTimeMs("2026-12-08", "12:00");
  assert.equal(unchartedDosesSinceCount(view(), marks, "2026-12-08", morning), 2);
  // Every due dose charted → nothing to say.
  const all = [
    ...marks,
    mark("2026-12-07", "20:00", "given"),
    mark("2026-12-08", "08:00", "given"),
    mark("2026-12-08", "20:00", "given"),
  ];
  assert.equal(unchartedDosesSinceCount(view(), all, "2026-12-08", now), 0);
  assert.equal(unchartedDosesNote(0), null);
});

test("T849: a dose recorded as Refused, Held or Wasted without a time is not called uncharted", () => {
  const now = centralWallTimeMs("2026-12-08", "21:00");
  const exception = (id: string, occurredOn: string, kind: "refused" | "held" | "wasted") => ({
    id, agencyId: "a1", individualId: "p1", medicationId: "m1", occurredOn, kind, pillsAffected: 1, reason: "Said no",
    createdBy: "u2", createdAt: `${occurredOn}T15:00:00.000Z`,
  });
  const marks = [mark("2026-12-06", "20:00", "given"), mark("2026-12-07", "08:00", "given")];
  // Owed with no mark: Dec 7 20:00, Dec 8 08:00, Dec 8 20:00. The MAR month
  // gives a day's untimed record to that day's earliest unmarked dose.
  const left = (doseExceptions: ReturnType<typeof exception>[], given = marks) =>
    unchartedDosesSinceCount(view({ doseExceptions }), given, "2026-12-08", now);
  assert.equal(left([]), 3);
  assert.equal(left([exception("e1", "2026-12-07", "refused")]), 2);
  assert.equal(left([exception("e1", "2026-12-08", "held"), exception("e2", "2026-12-08", "wasted")]), 1);
  assert.equal(left([exception("e1", "2026-12-08", "held"), exception("e2", "2026-12-08", "held"), exception("e3", "2026-12-08", "held")]), 1,
    "extra records on a day never cover another day");
  // The phone saves a refusal as a mark and a reason: one event, not two doses.
  assert.equal(left([exception("e1", "2026-12-08", "refused")], [...marks, mark("2026-12-08", "08:00", "refused")]), 2);
});

test("T549: PRN meds, meds without a schedule or a count record, and failed marks make no claim", () => {
  const now = centralWallTimeMs("2026-12-08", "21:00");
  assert.equal(unchartedDosesSinceCount(view({ kind: "prn", dosesPerDay: 0 }), [], "2026-12-08", now), 0);
  assert.equal(unchartedDosesSinceCount(view({ doseTimes: [] }), [], "2026-12-08", now), 0);
  assert.equal(unchartedDosesSinceCount(view({ deliveries: [] }), [], "2026-12-08", now), 0);
  assert.equal(unchartedDosesSinceCount(view(), null, "2026-12-08", now), 0);
});

test("T549: the uncharted note is plain and tells the reader what to do", () => {
  assert.equal(
    unchartedDosesNote(1),
    "1 dose since the last count is not charted yet, so on hand has not gone down for it. Chart it on the MAR, or count the bottle.",
  );
  assert.match(unchartedDosesNote(14) ?? "", /^14 doses since the last count are not charted yet/);
});

// ───────────────────────── T550 — one threshold unit ─────────────────────────

test("T550: a scheduled med's threshold reads in days, with the pill figure it equals", () => {
  const text = reorderThresholdText(view({ dosesPerDay: 2, lowThresholdDays: 7 }));
  assert.equal(text, "reorder when 7 days are left (about 14 pills at 2 per day)");
  assert.equal(reorderThresholdFieldLabel(view()), "Reorder when days left reach");
  assert.doesNotMatch(text, /reorder at \d+ pills/);
});

test("T550: a PRN med's threshold reads in pills on both the line and the field", () => {
  const prn = view({ kind: "prn", dosesPerDay: 0, lowThresholdDays: 5 });
  assert.equal(reorderThresholdText(prn), "reorder when 5 pills are left");
  assert.equal(reorderThresholdFieldLabel(prn), "Reorder when pills left reach");
});

test("T550: the forecast card offers Record count or delivery to managers", () => {
  const card = readFileSync("src/features/medInventory/MedInventoryCard.tsx", "utf8");
  assert.match(card, /Record count or delivery/);
  assert.match(card, /<DeliveryForm/);
  assert.match(card, /api\.recordMedDelivery\(/);
});

// ───────────────────────── T554 — truthful summary ─────────────────────────

test("T554: a home with no medications never reads 'all 0 medications stocked'", () => {
  const summary = summarizeMedSupply("s1", "Maple House", [], "2026-12-20");
  assert.equal(summary.summary, "Maple House: no medications on file for this home.");
  assert.doesNotMatch(summary.summary, /\b0 medications?\b/);
});

test("T554: summaries name only true, non-zero facts", () => {
  const counted = summarizeMedSupply("s1", "Maple House", [view()], "2026-12-08");
  assert.equal(counted.summary, "Maple House: the 1 counted medication is stocked.");
  const two = summarizeMedSupply(
    "s1",
    "Maple House",
    [view(), view({ medicationId: "m2" })],
    "2026-12-08",
  );
  assert.equal(two.summary, "Maple House: all 2 counted medications are stocked.");
  const uncounted = summarizeMedSupply(
    "s1",
    "Maple House",
    [view({ lastCountedOn: null, deliveries: [] })],
    "2026-12-08",
  );
  assert.match(uncounted.summary, /no medication counts recorded yet \(1 medication not counted\)/);
  const unknown = summarizeMedSupply(
    "s1",
    "Maple House",
    [view()],
    "2026-12-08",
    new Map([["m1", { kind: "unavailable" as const }]]),
  );
  assert.doesNotMatch(unknown.summary, /\b0 medications?\b/);
  assert.match(unknown.summary, /unavailable for 1 medication/);
});

// ───────────────────────── T551/T552 — checklist due + answered ─────────────────────────

test("T552: the deadline is Monday 4:00 PM Central of the checklist week", () => {
  // Week of Sun Dec 13 → due Mon Dec 14, 4:00 PM CST = 22:00 UTC.
  assert.equal(new Date(checklistDeadlineMs("2026-12-13")).toISOString(), "2026-12-14T22:00:00.000Z");
  assert.equal(checklistDueLabel("2026-12-13"), "Mon, Dec 14, 2026 · 4:00 PM CT");
});

test("T552: a prior-week row always has a real due state — never a dash", () => {
  const now = new Date("2026-12-20T06:09:00.000Z"); // Sun Dec 20, 00:09 CST
  const base = { weekOf: "2026-12-13", late: false };
  const onTime = checklistDueState({ ...base, submittedAt: "2026-12-14T15:00:00.000Z" }, now);
  assert.equal(onTime.kind, "submitted_on_time");
  assert.equal(onTime.dueLabel, "Mon, Dec 14, 2026 · 4:00 PM CT");
  const late = checklistDueState({ ...base, submittedAt: "2026-12-15T15:00:00.000Z" }, now);
  assert.equal(late.kind, "submitted_late");
  assert.equal(
    checklistDueState({ ...base, late: true, submittedAt: "2026-12-14T15:00:00.000Z" }, now).kind,
    "submitted_late",
    "a row flagged late on the record stays late",
  );
  const missed = checklistDueState({ ...base, submittedAt: null }, now);
  assert.equal(missed.kind, "missed");
  assert.equal(missed.stateText, "Missed — never submitted");
  for (const state of [onTime, late, missed]) {
    assert.notEqual(state.dueLabel.trim(), "—");
    assert.notEqual(state.stateText.trim(), "—");
  }
});

test("T552: the current week reads due, then overdue after Monday 4 PM Central", () => {
  const week = "2026-12-20";
  const sunday = new Date("2026-12-20T06:09:00.000Z");
  assert.equal(checklistDueState({ weekOf: week, submittedAt: null, late: false }, sunday).kind, "due");
  const mondayEvening = new Date("2026-12-21T23:00:00.000Z"); // 5 PM CST
  assert.equal(
    checklistDueState({ weekOf: week, submittedAt: null, late: false }, mondayEvening).kind,
    "overdue",
  );
});

test("T551/T553: answered over total, in words", () => {
  const items = [
    { answer: "Y" as const },
    { answer: "N" as const },
    { answer: "N/A" as const },
    { answer: null },
  ];
  assert.deepEqual(checklistAnsweredCount(items), { answered: 3, total: 4 });
  assert.equal(checklistAnsweredLabel(items), "3 of 4 answered");
  assert.equal(checklistAnswerText("Y"), "Yes");
  assert.equal(checklistAnswerText("N"), "No");
  assert.equal(checklistAnswerText("N/A"), "Not applicable");
  assert.equal(checklistAnswerText(null), "Not answered");
});

test("T551: homes with an active house manager (by site id or home name)", () => {
  const sites = [
    { id: "s1", name: "Maple House" },
    { id: "s2", name: "Willow House" },
    { id: "s3", name: "Oak House" },
  ];
  const homes = homesWithHouseManager(
    [
      { roleKey: "house_manager", siteId: "s1", site: "Maple House", expiresOn: null },
      { roleKey: "house_manager", siteId: null, site: "Willow House", expiresOn: null },
      { roleKey: "house_manager", siteId: "s3", site: "Oak House", expiresOn: "2026-12-01" },
      { roleKey: "dsp", siteId: "s3", site: "Oak House", expiresOn: null },
    ],
    sites,
    "2026-12-20",
  );
  assert.deepEqual([...homes].sort(), ["s1", "s2"]);
});

test("T551: a PM gets a phone Checklists door that opens Checklist assignments", () => {
  const pmPages = new Set(["Checklist assignments"]);
  const tiles = mobileTiles({
    roleKey: "program_manager",
    permissions: {},
    canPage: (page) => pmPages.has(page),
  });
  assert.ok(tiles.some((tile) => tile.id === "checklists"));
  assert.equal(checklistsTilePage((page) => pmPages.has(page)), "Checklist assignments");
  assert.equal(checklistsTilePage((page) => page === "Weekly checklist"), "Weekly checklist");
});

test("T551: the assignments board no longer promises a 6:00 AM scheduler", () => {
  const board = readFileSync("src/features/hmChecklist/ChecklistAssigner.tsx", "utf8");
  assert.doesNotMatch(board, /Auto-scheduler runs Sundays at 6:00 AM/);
  assert.match(board, /api\.rolloverWeeklyChecklists\(\)/);
  assert.match(board, /No house manager at this home/);
});

// ───────────────────────── T555 — health-log Activity ─────────────────────────

test("T555: the Activity sentences name who, what, and why — not the person or values", () => {
  assert.equal(
    healthTrackActivityDetail({
      actorName: "Test DSP",
      change: "recorded",
      kind: "vitals",
      occurredOn: "2026-12-19",
    }),
    "Test DSP recorded a Vitals health record dated Dec 19, 2026",
  );
  assert.equal(
    healthTrackActivityDetail({
      actorName: "Test DSP",
      change: "edited",
      kind: "glucose",
      occurredOn: "2026-12-19",
      reason: "Typo in the reading.",
    }),
    "Test DSP edited a Blood glucose health record dated Dec 19, 2026 — reason: Typo in the reading.",
  );
  assert.match(
    healthTrackActivityDetail({
      actorName: "Test HM",
      change: "voided",
      kind: "sleep",
      occurredOn: "2026-12-18",
      reason: "Wrong person.",
    }),
    /^Test HM voided a Sleep health record dated Dec 18, 2026 — reason: Wrong person\.$/,
  );
});

test("T555 (local): create, edit and void each write an Activity row by the actor", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const dsp = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_DSP_USERNAME,
    password: DEMO_PASSWORD,
  });
  const workspace = await api.loadWorkspace(dsp);
  const person = workspace.individuals[0];
  const saved = await api.addHealthTrackEntry(person.id, {
    kind: "vitals",
    occurredOn: "2026-12-19",
    details: { timeOfDay: "08:30", pulse: "72" },
  });
  await api.correctHealthTrackEntry(
    saved.id,
    { kind: "vitals", occurredOn: "2026-12-19", details: { timeOfDay: "08:30", pulse: "74" } },
    "Re-read the monitor.",
  );
  await api.voidHealthTrackEntry(saved.id, "Recorded for the wrong time.");
  const rows = store.db.audit.filter((row) => row.targetId === saved.id);
  const byAction = Object.fromEntries(rows.map((row) => [row.action, row]));
  // The fourth action, "reviewed", is a manager's or nurse's: healthReview.test.ts.
  const { recorded, edited, voided } = HEALTH_TRACK_ACTIVITY_ACTIONS;
  for (const action of [recorded, edited, voided]) {
    assert.ok(byAction[action], `${action} is in Activity`);
    assert.equal(byAction[action].actorId, dsp.userId);
    assert.ok(byAction[action].createdAt, "the row carries its time");
    assert.ok(byAction[action].detail.startsWith(dsp.fullName), "the row names the author");
  }
  assert.match(byAction[HEALTH_TRACK_ACTIVITY_ACTIONS.edited].detail, /reason: Re-read the monitor\.$/);
  assert.match(byAction[HEALTH_TRACK_ACTIVITY_ACTIONS.voided].detail, /reason: Recorded for the wrong time\.$/);
  assert.doesNotMatch(byAction[HEALTH_TRACK_ACTIVITY_ACTIONS.recorded].detail, new RegExp(person.name));
});

/** A minimal chainable stand-in for the Supabase query builder. */
function fakeClient(log: { table: string; op: string; payload?: unknown }[]) {
  const row = {
    id: "entry-1",
    agency_id: "a1",
    individual_id: "p1",
    kind: "vitals",
    occurred_on: "2026-12-19",
    title: "Vitals",
    details: { pulse: "72" },
    flagged_abnormal: false,
    note: "",
    recorded_by_user_id: "u1",
    created_at: "2026-12-19T14:00:00.000Z",
  };
  const builder = (table: string) => {
    let op = "select";
    const chain: Record<string, unknown> = {};
    const result = () => ({ data: table === "audit_events" ? null : row, error: null });
    for (const name of ["select", "eq", "order", "in", "not", "lt", "is"]) {
      chain[name] = () => chain;
    }
    chain.insert = (payload: unknown) => {
      op = "insert";
      log.push({ table, op, payload });
      return chain;
    };
    chain.update = (payload: unknown) => {
      op = "update";
      log.push({ table, op, payload });
      return chain;
    };
    chain.single = async () => result();
    chain.maybeSingle = async () => result();
    chain.then = (resolve: (value: unknown) => void) => resolve(result());
    void op;
    return chain;
  };
  return {
    from: (table: string) => builder(table),
    rpc: async (name: string, payload: unknown) => {
      log.push({ table: name, op: "rpc", payload });
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
}

function hostedWithSession(log: { table: string; op: string; payload?: unknown }[]) {
  const api = new HostedApi(fakeClient(log)) as unknown as Record<string, unknown>;
  const session = {
    userId: "u1",
    agencyId: "a1",
    fullName: "Test DSP",
    roleKey: "dsp",
    role: "dsp",
    permissions: { "health.record": true },
  };
  api.requireSession = async () => session;
  api.requirePermission = () => undefined;
  api.assertBehaviorIndividual = async () => undefined;
  api.emitHealthAlert = async () => undefined;
  api.emitLowFluidAlerts = async () => undefined;
  api.profileNames = async () => new Map([["u1", "Test DSP"]]);
  return api as unknown as HostedApi;
}

test("T555 (hosted): create, edit and void each insert an audit_events row", async () => {
  const log: { table: string; op: string; payload?: unknown }[] = [];
  const api = hostedWithSession(log);
  await api.addHealthTrackEntry("p1", {
    kind: "vitals",
    occurredOn: "2026-12-19",
    details: { timeOfDay: "08:30", pulse: "72" },
  });
  await api.correctHealthTrackEntry(
    "entry-1",
    { kind: "vitals", occurredOn: "2026-12-19", details: { timeOfDay: "08:30", pulse: "74" } },
    "Re-read the monitor.",
  );
  await api.voidHealthTrackEntry("entry-1", "Recorded for the wrong time.");
  const audits = log
    .filter((entry) => entry.table === "audit_events" && entry.op === "insert")
    .map((entry) => entry.payload as { action: string; detail: string; actor_id: string; target_id: string });
  assert.deepEqual(
    audits.map((a) => a.action),
    [
      HEALTH_TRACK_ACTIVITY_ACTIONS.recorded,
      HEALTH_TRACK_ACTIVITY_ACTIONS.edited,
      HEALTH_TRACK_ACTIVITY_ACTIONS.voided,
    ],
  );
  for (const audit of audits) {
    assert.equal(audit.actor_id, "u1");
    assert.equal(audit.target_id, "entry-1");
    assert.ok(audit.detail.startsWith("Test DSP "));
  }
  assert.match(audits[1].detail, /reason: Re-read the monitor\.$/);
  assert.match(audits[2].detail, /Vitals health record dated Dec 19, 2026 — reason: Recorded for the wrong time\.$/);
});

test("T555 (hosted): a failed Activity write after a save does not report the save as failed", async () => {
  const log: { table: string; op: string; payload?: unknown }[] = [];
  const api = hostedWithSession(log) as unknown as Record<string, unknown>;
  api.audit = async () => {
    throw new Error("Could not write the audit event.");
  };
  const originalError = console.error;
  console.error = () => undefined;
  try {
    const entry = await (api as unknown as HostedApi).addHealthTrackEntry("p1", {
      kind: "vitals",
      occurredOn: "2026-12-19",
      details: { timeOfDay: "08:30", pulse: "72" },
    });
    assert.equal(entry.id, "entry-1", "the saved entry is returned, not a failure");
  } finally {
    console.error = originalError;
  }
});
