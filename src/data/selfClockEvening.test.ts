/**
 * T544 — evening phone clock (iOS audit 2026-12-19, ~20:45 CST).
 *
 * A DSP clocked in on the phone at night. The punch saved, but the phone
 * still said "You are clocked out / No punches today", a second tap was
 * refused ("Already clocked in — clock out first"), and no Clock out was
 * ever offered: the punch was stranded.
 *
 * Root cause: the phone (and the Hub Time clock tab) read punches with the
 * zone-less text window `${today}T00:00:00`..`${today}T23:59:59`. The hosted
 * database reads that in UTC (the local store compares it as text), so after
 * 6 PM Central the just-saved punch fell outside "today". The store's guard
 * used the real Central day, so the two disagreed. And the store's guard only
 * read today, so a clock-in from before Central midnight could never be
 * closed from the phone the next morning.
 *
 * Generic fixtures, fake ids.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/selfClockEvening.test.ts
 */
import { describe, test, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  createHrStore,
  punchStateWindow,
  selfClockView,
  type HrStore,
} from "./hrStore";
import type { HrPunch } from "./hr";

const AGENCY = "agency-t544";
const STAFF = "staff-t544";

/** 2026-12-19 20:45 CST — the audit's evening. */
const EVENING = "2026-12-20T02:45:00.000Z";
/** 2026-12-20 07:05 CST — the next morning. */
const NEXT_MORNING = "2026-12-20T13:05:00.000Z";

function at(iso: string): void {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });
}

afterEach(() => {
  mock.timers.reset();
});

async function staffStore(agency: string): Promise<HrStore> {
  const store = createHrStore({ agencyId: agency, userId: STAFF, roleKey: "dsp" });
  await store.grantRemotePunch(STAFF, STAFF);
  return store;
}

let seq = 0;
function punch(kind: HrPunch["kind"], punchedAt: string): HrPunch {
  seq += 1;
  return {
    id: `t544-${seq}`,
    agencyId: AGENCY,
    siteId: null,
    staffId: STAFF,
    kind,
    punchedAt,
    source: "hub",
    note: null,
    shiftId: null,
  };
}

describe("punchStateWindow", () => {
  test("ends at the end of today (Central) and reaches back past midnight", () => {
    const w = punchStateWindow(new Date(EVENING));
    // Central day Dec 19 ends 05:59:59.999Z Dec 20.
    assert.equal(w.to, "2026-12-20T05:59:59.999Z");
    assert.ok(Date.parse(w.from) <= Date.parse("2026-12-12T02:45:00.000Z"));
    assert.ok(EVENING >= w.from && EVENING <= w.to, "the evening punch is inside");
  });
});

describe("selfClockView", () => {
  test("an evening clock-in reads as clocked in, listed under today", () => {
    const view = selfClockView([punch("in", EVENING)], new Date("2026-12-20T02:50:00.000Z"));
    assert.equal(view.clockedIn, true);
    assert.equal(view.sinceIso, EVENING);
    assert.equal(view.openFromEarlierDay, false);
    assert.equal(view.punches.length, 1);
  });

  test("last night's open clock-in is still open the next morning, and shown", () => {
    const view = selfClockView(
      [punch("in", "2026-12-18T20:00:00.000Z"), punch("out", "2026-12-19T02:00:00.000Z"), punch("in", EVENING)],
      new Date(NEXT_MORNING),
    );
    assert.equal(view.clockedIn, true);
    assert.equal(view.sinceIso, EVENING);
    assert.equal(view.openFromEarlierDay, true);
    // Only the open clock-in — not the closed shift from the day before.
    assert.deepEqual(view.punches.map((p) => p.punchedAt), [EVENING]);
  });

  test("a closed shift from yesterday leaves today clocked out and empty", () => {
    const view = selfClockView(
      [punch("in", "2026-12-19T14:00:00.000Z"), punch("out", "2026-12-19T22:00:00.000Z")],
      new Date(NEXT_MORNING),
    );
    assert.equal(view.clockedIn, false);
    assert.equal(view.sinceIso, null);
    assert.equal(view.punches.length, 0);
  });

  test("a repeat clock-in walks like the kiosk: one out closes the session", () => {
    const view = selfClockView(
      [punch("in", "2026-12-20T00:00:00.000Z"), punch("in", "2026-12-20T00:02:00.000Z"), punch("out", "2026-12-20T01:00:00.000Z")],
      new Date(EVENING),
    );
    assert.equal(view.clockedIn, false);
  });
});

describe("hub clock in/out across the evening and Central midnight (local store)", () => {
  test("evening: clock in, the phone's read sees it, clock out closes it", async () => {
    at(EVENING);
    const store = await staffStore(`${AGENCY}-evening`);
    const saved = await store.clockIn();
    const w = punchStateWindow();
    const view = selfClockView(await store.listPunches(STAFF, w.from, w.to));
    assert.equal(view.clockedIn, true, "the phone shows clocked in, not clocked out");
    assert.ok(view.punches.some((p) => p.id === saved.id), "the punch is in today's list");
    await assert.rejects(() => store.clockIn(), /Already clocked in/);
    at("2026-12-20T03:30:00.000Z");
    const out = await store.clockOut();
    assert.equal(out.kind, "out");
    const after = selfClockView(await store.listPunches(STAFF, w.from, punchStateWindow().to));
    assert.equal(after.clockedIn, false);
  });

  test("the old zone-less text window missed the evening punch (the bug)", async () => {
    at(EVENING);
    const store = await staffStore(`${AGENCY}-oldwindow`);
    await store.clockIn();
    const rows = await store.listPunches(STAFF, "2026-12-19T00:00:00", "2026-12-19T23:59:59");
    assert.equal(rows.length, 0, "regression guard: this is why the phone said clocked out");
  });

  test("a stranded evening clock-in can be closed the next morning", async () => {
    at(EVENING);
    const store = await staffStore(`${AGENCY}-stranded`);
    await store.clockIn();
    at(NEXT_MORNING);
    // Before T544 this threw "No open clock-in to close." (today-only read).
    const out = await store.clockOut();
    assert.equal(out.kind, "out");
    // ...and a fresh clock-in no longer stacks on an invisible open one.
    const w = punchStateWindow();
    assert.equal(selfClockView(await store.listPunches(STAFF, w.from, w.to)).clockedIn, false);
  });

  test("the next morning a second clock-in on top of last night's is refused", async () => {
    at(EVENING);
    const store = await staffStore(`${AGENCY}-stack`);
    await store.clockIn();
    at(NEXT_MORNING);
    await assert.rejects(() => store.clockIn(), /Already clocked in/);
  });
});
