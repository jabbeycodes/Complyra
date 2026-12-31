/**
 * T831, T832, T806 and T807 on Team Schedule and the swap board, over the real local
 * store. The workspace reload is held open where that is what matters: on a
 * full agency it takes seconds, and nothing on the schedule waits for it.
 */
import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { apiWith, click, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";
import { createHrStore, type HrStore } from "../../data/hrStore";
import type { HrShift, HrShiftSwap } from "../../data/hr";
import { normalizeSiteFacts } from "../../data/siteReview";
import type { SessionUser } from "../../data/types";
import type { WorkspaceView } from "../../data/localApi";

const AGENCY = "agency-small";
const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const person = (userId: string, roleKey: string, permissions: Record<string, boolean> = {}) =>
  ({
    userId, roleKey, role: roleKey, fullName: `Test ${userId}`, email: `${userId}@example.com`, username: userId,
    agencyId: AGENCY, agencyName: "Test agency", agencyCode: "TEST", siteId: "site-1", mustChangePassword: false,
    expiresOn: null, permissions: { "hub.access": true, ...permissions }, platformAdmin: false, agencyStatus: "active",
  }) as unknown as SessionUser;
const PM = person("pm", "program_manager", { "hub.view_team": true, "hub.manage_schedule": true });
const OWNER = person("owner", "dsp");
const ASKED = person("asked", "dsp");
const STAFF = [PM, OWNER, ASKED].map((row) => ({ userId: row.userId, fullName: row.fullName, email: row.email, roleKey: row.roleKey, siteId: "site-1" }));
const SITES = [{ id: "site-1", name: "Maple House", facts: normalizeSiteFacts({ staffed24h: true }) }];

let dom: JSDOM;
let close: (() => Promise<void>) | null = null;
before(() => {
  dom = installDom();
  // The store needs an address to have storage; this jsdom typing leaves the method out.
  (dom as unknown as { reconfigure: (to: { url: string }) => void }).reconfigure({ url: "http://localhost/" });
  Object.assign(globalThis, {
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    AbortController: dom.window.AbortController,
    AbortSignal: dom.window.AbortSignal,
  });
});
after(() => dom.window.close());
beforeEach(() => {
  dom.window.localStorage.clear();
  // The schedule remembers which week was open.
  dom.window.history.replaceState(null, "");
});
afterEach(async () => {
  await close?.();
  close = null;
});

const storeOf = (who: SessionUser) => createHrStore({ agencyId: AGENCY, userId: who.userId, roleKey: who.roleKey });

/** `reload` is the whole-workspace refresh a save asks for. */
async function openTab(who: SessionUser, tab: string, store: HrStore = storeOf(who), reload: () => Promise<void> = async () => {}) {
  const { EmployeeHubShell } = await import("./EmployeeHubPage");
  const { DataContext } = await import("../../data/DataProvider");
  const api = apiWith({ listStaffNeedingClearance: async () => [], getStaffTrainingProfile: async () => ({ clearedForInRatio: true }) });
  const workspace = { staff: [], sites: SITES, individuals: [], planStacks: [], plans: [], requirements: [], assignmentSiteIds: [] } as unknown as WorkspaceView;
  const view = await renderWithData(
    <DataContext.Provider value={{ api, session: who, workspace, refresh: reload } as never}>
      <EmployeeHubShell session={who} store={store} staffList={STAFF} sites={SITES} initialTab={tab} />
    </DataContext.Provider>,
    { api, session: who, workspace },
  );
  close = view.cleanup;
  for (let i = 0; i < 40 && /Loading/.test(document.body.textContent ?? ""); i += 1) await settle(2);
}
const region = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
const named = (name: RegExp, within: ParentNode = document) =>
  [...within.querySelectorAll("button")].find((el) => name.test(el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""));
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const React = await import("react");
  const kind = field.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement : dom.window.HTMLInputElement;
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(kind.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

/* ---------------------------------- T831 ---------------------------------- */

test("T831: a new draft can be cancelled while the workspace is still reloading", async () => {
  let reloads = 0;
  await openTab(PM, "team-schedule", storeOf(PM), () => {
    reloads += 1;
    return new Promise<void>(() => {});
  });
  // Next week: every day there is still to come.
  await click(named(/^Next week$/));
  await click(named(/^Add shift$/));
  await click(named(/^Save shift$/));
  await settle();
  assert.match(document.querySelector(".sched-saved")?.textContent ?? "", /Saved as a draft/);
  assert.equal(reloads, 1, "the Activity log is still brought up to date");

  const cancel = named(/^Cancel shift /) as HTMLButtonElement;
  assert.ok(cancel, "the new draft is on the schedule");
  assert.equal(cancel.disabled, false, "without opening and closing Edit first");
  await click(cancel);
  await click(named(/^Yes, cancel/));
  await settle();
  assert.match(document.querySelector(".sched-saved")?.textContent ?? "", /Shift cancelled/);
  assert.equal(named(/^Cancel shift /), undefined);
});

test("T831: a second press while the save itself is running is still held", async () => {
  const store = storeOf(PM);
  let calls = 0;
  store.createShift = () => {
    calls += 1;
    return new Promise<HrShift>(() => {});
  };
  await openTab(PM, "team-schedule", store);
  await click(named(/^Next week$/));
  await click(named(/^Add shift$/));
  await click(named(/^Save shift$/));
  const save = named(/^Save shift$/) as HTMLButtonElement;
  assert.equal(save.disabled, true);
  await click(save);
  assert.equal(calls, 1);
});

for (const surface of ["phone schedule", "house board"] as const) {
  test(`T831: ${surface} lets the next shift be cancelled while the workspace is still reloading`, async () => {
    // Next Wednesday or later, inside next week for any day this runs on.
    const { currentWeekStart, chicagoShiftInstants } = await import("../coverage/coverageWeek");
    const day = new Date(Date.parse(`${currentWeekStart()}T12:00:00Z`) + 9 * 24 * HOUR).toISOString().slice(0, 10);
    for (const [from, to] of [["06:00", "10:00"], ["14:00", "18:00"]])
      await storeOf(PM).createShift({ siteId: "site-1", staffId: null, title: "Coverage", ...chicagoShiftInstants(day, from, to), status: "scheduled", notes: null });
    const { DataContext } = await import("../../data/DataProvider");
    const { default: MobileScheduling } = await import("../mobile/MobileScheduling");
    const { default: SiteCoverageBoard } = await import("../coverage/SiteCoverageBoard");
    const site = { id: "site-1", name: "Maple House", ...SITES[0].facts };
    const api = apiWith({ listStaffNeedingClearance: async () => [], getShiftAccountability: async () => [] });
    const workspace = { staff: [], sites: [site], individuals: [], planStacks: [], plans: [], requirements: [], assignmentSiteIds: [], branding: { logoUrl: null } } as unknown as WorkspaceView;
    const view = await renderWithData(
      <DataContext.Provider value={{ api, session: PM, workspace, refresh: () => new Promise<void>(() => {}) } as never}>
        {surface === "house board"
          ? <SiteCoverageBoard siteId="site-1" />
          : <MobileScheduling {...({ api, session: PM, sites: [site], staff: [], siteId: "site-1", onSiteChange: () => {} } as never as Parameters<typeof MobileScheduling>[0])} />}
      </DataContext.Provider>,
      { api, session: PM, workspace },
    );
    close = view.cleanup;
    await click(named(/^Next week/));
    await settle();
    await click(named(/^Cancel shift$/));
    await click(named(/^Yes, cancel/));
    await settle();
    assert.match(document.body.textContent ?? "", /Shift cancelled/);
    // The house board's own row button stays on; its week actions follow the save.
    const next = named(surface === "house board" ? /^Fill open hours$/ : /^Cancel shift$/) as HTMLButtonElement;
    assert.ok(next);
    assert.equal(next.disabled, false);
  });
}

/* ---------------------------------- T806 ---------------------------------- */

const shiftForm = () => document.querySelector<HTMLElement>(".hub-shift-form")!;
const field = (label: RegExp) =>
  [...shiftForm().querySelectorAll("label")].find((el) => label.test(el.textContent?.trim() ?? ""))!;
const input = (label: RegExp) => field(label).querySelector("input")!;
const saveButton = () => shiftForm().querySelector<HTMLButtonElement>(".hub-form-actions .primary")!;
/** A Central calendar day this many days from today. */
async function dayFromToday(days: number) {
  const { centralTodayIso } = await import("../../data/menuRecords");
  return new Date(Date.parse(`${centralTodayIso()}T12:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
}
async function pickPerson(name: RegExp) {
  await click(field(/^Assign to/).querySelector<HTMLElement>('[role="combobox"]')!);
  await settle();
  await click([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => name.test(el.textContent ?? ""))!);
  await settle();
}
/** Every row the form sent to the store, saved for real. */
function recorded(store: HrStore) {
  const sent: Array<Parameters<HrStore["createShift"]>[0]> = [];
  const create = store.createShift.bind(store);
  store.createShift = (row) => {
    sent.push(row);
    return create(row);
  };
  return { store, sent };
}

test("T806: a shift whose hours are over is added to the record, with its reason", async () => {
  const { store, sent } = recorded(storeOf(PM));
  await openTab(PM, "team-schedule", store);
  await click(named(/^Add shift$/));
  assert.equal(input(/^Date/).min, "", "the date picker offers past days");
  await type(input(/^Date/), await dayFromToday(-2));
  assert.equal(saveButton().textContent?.trim(), "Save past shift");
  assert.doesNotMatch(shiftForm().textContent ?? "", /Choose today or a later day/);
  assert.equal(field(/^Status/), undefined, "it goes on the record: there is no draft to publish later");

  await click(saveButton());
  assert.match(shiftForm().querySelector(".hub-error")?.textContent ?? "", /Choose who worked this shift/);
  await pickPerson(/Test owner/);
  await click(saveButton());
  assert.match(shiftForm().querySelector(".hub-error")?.textContent ?? "", /Write the reason/);
  assert.equal(sent.length, 0);

  await type(shiftForm().querySelector("textarea")!, "Left off the schedule");
  await click(saveButton());
  await settle();
  assert.match(document.querySelector(".sched-saved")?.textContent ?? "", /Past shift added: .*Test owner\. The reason is in the activity log\./);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].status, "published");
  assert.equal(sent[0].correctionReason, "Left off the schedule");
});

test("T806: a reason typed for a past shift is not carried to one still to come", async () => {
  const { store, sent } = recorded(storeOf(PM));
  await openTab(PM, "team-schedule", store);
  await click(named(/^Add shift$/));
  await type(input(/^Date/), await dayFromToday(-2));
  await type(shiftForm().querySelector("textarea")!, "Left off the schedule");
  await type(input(/^Date/), await dayFromToday(3));
  assert.equal(saveButton().textContent?.trim(), "Save shift");
  assert.ok(field(/^Status/), "a shift to come is a draft or published, as before");
  await type(input(/^Date/), await dayFromToday(-2));
  assert.equal(shiftForm().querySelector("textarea")!.value, "");
  await type(input(/^Date/), await dayFromToday(3));
  await click(saveButton());
  await settle();
  assert.match(document.querySelector(".sched-saved")?.textContent ?? "", /Saved as a draft/);
  assert.equal(sent[0].status, "scheduled");
  assert.equal(sent[0].correctionReason, undefined);
});

test("T806: a shift under way is still refused, and says what to do", async () => {
  const { shiftFormFromSpan } = await import("../../data/shiftForm");
  const { store, sent } = recorded(storeOf(PM));
  await openTab(PM, "team-schedule", store);
  await click(named(/^Add shift$/));
  const now = shiftFormFromSpan(inHours(-1), inHours(1));
  await type(input(/^Date/), now.date);
  await type(input(/^Start/), now.start);
  await type(input(/^End/), now.end);
  assert.equal(saveButton().textContent?.trim(), "Save shift");
  await click(saveButton());
  assert.match(shiftForm().querySelector(".hub-error")?.textContent ?? "", /has already started\. Choose a later start, or add it once it has ended\./);
  assert.equal(sent.length, 0);
});

test("T806: a past shift never puts one person on two shifts", async () => {
  const { chicagoShiftInstants } = await import("../coverage/coverageWeek");
  const day = await dayFromToday(-2);
  const { store, sent } = recorded(storeOf(PM));
  await store.createShift({
    siteId: "site-1", staffId: OWNER.userId, title: "Worked", ...chicagoShiftInstants(day, "12:00", "20:00"),
    status: "published", notes: null, correctionReason: "Seed",
  });
  sent.length = 0;
  await openTab(PM, "team-schedule", store);
  await click(named(/^Add shift$/));
  await type(input(/^Date/), day);
  await type(input(/^End/), "10:00");
  await pickPerson(/Test owner/);
  await type(shiftForm().querySelector("textarea")!, "Left off the schedule");
  await type(input(/^End/), "16:00");
  assert.match(shiftForm().querySelector('[data-testid="shift-overlap-warning"]')?.textContent ?? "", /cannot work two shifts at once/);
  assert.equal(saveButton().disabled, true);
  assert.equal(sent.length, 0);
});

test("T806: correcting a past shift says Save correction from the start", async () => {
  // Whole minutes, as the form writes them: nothing about the shift reads as changed.
  const minutesAgo = (n: number) => new Date((Math.floor(Date.now() / 60_000) - n) * 60_000).toISOString();
  const worked = shift("worked", 0, 0, { startsAt: minutesAgo(2), endsAt: minutesAgo(1) });
  await openTab(PM, "team-schedule", seeded(PM, [worked], []));
  await settle(20);
  await click(named(/^Correct past shift/));
  assert.match(shiftForm().querySelector("h3")?.textContent ?? "", /Correct a past shift/);
  assert.equal(saveButton().textContent?.trim(), "Save correction");
});

/* ------------------------------ T832 and T807 ----------------------------- */

const shift = (id: string, from: number, to: number, over: Partial<HrShift> = {}): HrShift =>
  ({
    id, agencyId: AGENCY, siteId: "site-1", staffId: OWNER.userId, title: `Shift ${id}`, startsAt: inHours(from), endsAt: inHours(to),
    status: "published", notes: null, createdBy: PM.userId, ...over,
  }) as HrShift;
const swap = (id: string, over: Partial<HrShiftSwap> = {}): HrShiftSwap =>
  ({
    id: `swap-${id}`, agencyId: AGENCY, requesterId: OWNER.userId, offeredShiftId: id, requestedShiftId: null, targetStaffId: null,
    status: "pending", decidedBy: null, decidedAt: null, decisionNote: null, createdAt: inHours(-24 * 30), updatedAt: inHours(-24 * 30),
    postedBy: OWNER.userId, acceptedAt: null, ...over,
  }) as HrShiftSwap;
/** The real store with these rows; a write to a swap is recorded, never faked. */
function seeded(who: SessionUser, shifts: HrShift[], swaps: HrShiftSwap[]) {
  const store = storeOf(who);
  store.listShiftSwaps = async () => swaps;
  store.listShifts = async (from, to) => shifts.filter((row) => row.startsAt >= from && row.startsAt <= to);
  store.listShiftsById = async (ids) => shifts.filter((row) => ids.includes(row.id));
  return store;
}
const rowWith = (text: RegExp, within: ParentNode) =>
  [...within.querySelectorAll("li")].find((el) => text.test(el.textContent ?? ""))!;

test("T832: the note never says coverage is confirmed, with or without someone on the swap", async () => {
  await openTab(PM, "team-schedule", seeded(PM, [shift("open", 48, 56), shift("named", 72, 80)], [
    swap("open"), swap("named", { targetStaffId: ASKED.userId }),
  ]));
  const list = region("Shift swap approvals");
  for (const which of [/Shift open/, /Shift named/]) {
    await click(named(/^Decide$/, rowWith(which, list)));
    const note = rowWith(which, list).querySelector("input")!;
    assert.equal(note.value, "");
    assert.doesNotMatch(`${note.placeholder} ${rowWith(which, list).textContent}`, /coverage confirmed/i);
    await click(named(/^Cancel$/, rowWith(which, list)));
  }
});

test("T832: a note written on one swap is not carried to the next one", async () => {
  await openTab(PM, "team-schedule", seeded(PM, [shift("first", 48, 56), shift("second", 72, 80)], [swap("first"), swap("second")]));
  const list = region("Shift swap approvals");
  await click(named(/^Decide$/, rowWith(/Shift first/, list)));
  await type(rowWith(/Shift first/, list).querySelector("input")!, "Covered by the float");
  await click(named(/^Cancel$/, rowWith(/Shift first/, list)));
  await click(named(/^Decide$/, rowWith(/Shift second/, list)));
  assert.equal(rowWith(/Shift second/, list).querySelector("input")!.value, "");
});

test("T807: a manager sees a swap past its shift as expired, kept, with nothing left to decide", async () => {
  await openTab(PM, "team-schedule", seeded(PM, [shift("past", -72, -64), shift("old", -24 * 20, -24 * 20 + 8), shift("ahead", 48, 56)], [
    swap("past"), swap("old", { targetStaffId: ASKED.userId }), swap("ahead"),
  ]));
  const list = region("Shift swap approvals");
  for (const which of [/Shift past/, /Shift old/]) {
    const row = rowWith(which, list);
    assert.ok(row, "the record is still there, also when the shift is older than a week");
    assert.match(row.textContent ?? "", /Expired/);
    assert.match(row.textContent ?? "", /has passed/);
    assert.doesNotMatch(row.textContent ?? "", /pending|Waiting for someone to claim|Check with them/i);
    assert.equal(row.querySelectorAll("button").length, 0);
    assert.ok(row.querySelector("svg"), "an icon beside the words");
  }
  const ahead = rowWith(/Shift ahead/, list);
  assert.match(ahead.textContent ?? "", /pending/);
  assert.ok(named(/^Decide$/, ahead));
});

test("T807: with only expired swaps, nothing is said to be pending or decided", async () => {
  await openTab(PM, "team-schedule", seeded(PM, [shift("past", -72, -64)], [swap("past")]));
  const text = region("Shift swap approvals").textContent ?? "";
  assert.match(text, /No pending swaps/);
  assert.doesNotMatch(text, /All swap requests have been decided/);
});

test("T807: the owner and the person asked see it expired, with no Cancel or Accept", async () => {
  const shifts = [shift("past", -72, -64)];
  const swaps = [swap("past", { targetStaffId: ASKED.userId, acceptedAt: inHours(-96) })];
  for (const who of [OWNER, ASKED]) {
    await openTab(who, "schedule", seeded(who, shifts, swaps));
    const board = region("Shift swaps");
    const row = rowWith(/Shift past/, board);
    assert.ok(row, `${who.userId} still has the record`);
    assert.match(row.textContent ?? "", /Expired/);
    assert.doesNotMatch(row.textContent ?? "", /pending|until a manager approves/i);
    assert.equal(row.querySelectorAll("button").length, 0);
    assert.match(board.textContent ?? "", /No open swaps/);
    await close!();
    close = null;
  }
});

test("T807: an expired trade does not count as already offered, and its row stays as it was", async () => {
  await openTab(OWNER, "schedule", seeded(OWNER, [shift("mine", 48, 56), shift("theirs", -72, -64, { staffId: ASKED.userId })], [
    swap("mine", { targetStaffId: ASKED.userId, requestedShiftId: "theirs" }),
  ]));
  const board = region("Shift swaps");
  assert.doesNotMatch(board.textContent ?? "", /already offered for swap|no shift to offer/);
  const row = rowWith(/Offering .*Shift mine/, board);
  assert.match(row.textContent ?? "", /Expired/);
  assert.match(row.textContent ?? "", /in exchange has passed/);
  assert.equal(row.querySelectorAll("button").length, 0);
});
