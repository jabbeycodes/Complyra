/**
 * Scheduling safeguards fail safe: when approved time off, training clearance
 * or the other shifts cannot be read, the save is refused in plain words, and
 * a later successful read clears the refusal. Real screens over the real local
 * store, with one read failing at a time. Test people are generic.
 */
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { apiWith, click, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";
import { chicagoShiftInstants, currentWeekStart } from "../coverage/coverageWeek";
import { unreadChecksMessage } from "../coverage/scheduleChecks";
import { createHrStore, type HrStore } from "../../data/hrStore";
import type { HrShift } from "../../data/hr";
import type { WorkspaceView } from "../../data/localApi";
import { DEFAULT_SITE_FACTS } from "../../data/siteReview";
import type { SessionUser } from "../../data/types";

let dom: JSDOM;
before(() => {
  dom = installDom();
  // jsdom has no layout, so the select and drawer need these stand-ins.
  Object.assign(globalThis, {
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    AbortController: dom.window.AbortController,
    AbortSignal: dom.window.AbortSignal,
  });
});
after(() => dom.window.close());

const session = {
  userId: "manager", agencyId: "a1", fullName: "Test Manager", roleKey: "administrator", agencyStatus: "active",
} as unknown as SessionUser;
const site = { id: "house", name: "Test House", ...DEFAULT_SITE_FACTS };
const person = (id: string, name: string, roleKey: string, siteId = "house") => ({
  id, name, role: roleKey, roleKey, siteId, site: "Test House", siteName: "Test House", assignedSiteIds: [], expiresOn: null,
});
const staff = [person("dsp1", "Test DSP", "dsp"), person("nurse1", "Test Nurse", "nurse")];
const workspace = {
  staff, sites: [site], individuals: [], planStacks: [], plans: [], requirements: [], assignmentSiteIds: [],
  branding: { logoUrl: null },
} as unknown as WorkspaceView;

const week = currentWeekStart();
const nextWeek = new Date(Date.parse(`${week}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
/** Someone else's published shift, there for the Change sheets to open. */
const existing = {
  id: "shift1", agencyId: "a1", siteId: "house", staffId: "other", title: "Coverage",
  ...chicagoShiftInstants(nextWeek, "06:00", "14:00"), status: "published", notes: null,
} as unknown as HrShift;
/** The same shift a week ago: over, so it can only be corrected. */
const lastWeek = new Date(Date.parse(`${week}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
const past = { ...existing, id: "past1", ...chicagoShiftInstants(lastWeek, "06:00", "14:00") } as HrShift;

let shifts: HrShift[];
let fail: { shifts: boolean; timeOff: boolean; list: boolean; profile: boolean };
let saved: string[];
beforeEach(() => {
  // Each test opens the page anew: the phone keeps its week on the history entry.
  window.history.replaceState(null, "");
  fail = { shifts: false, timeOff: false, list: false, profile: false };
  saved = [];
  shifts = [existing];
  const proto = Object.getPrototypeOf(createHrStore({ agencyId: "a1", userId: "manager" })) as HrStore;
  const down = () => { throw new Error("network down"); };
  mock.method(proto, "listShifts", async (_from: string, _to: string, siteId?: string) =>
    // The desktop reads this house's own rows separately from every house's.
    fail.shifts && !siteId ? down() : shifts);
  mock.method(proto, "listTimeOffRequests", async () => (fail.timeOff ? down() : []));
  mock.method(proto, "createShift", async () => { saved.push("create"); return existing; });
  mock.method(proto, "updateShift", async () => { saved.push("update"); });
});
/** Closes the open screen, also after a failed assertion. */
let close: (() => Promise<void>) | null = null;
const render: typeof renderWithData = async (...args) => {
  const view = await renderWithData(...args);
  close = view.cleanup;
  return view;
};
async function closeScreen() {
  await close?.();
  close = null;
}
afterEach(async () => {
  await closeScreen();
  mock.restoreAll();
});

const api = apiWith({
  listStaffNeedingClearance: async () => {
    if (fail.list) throw new Error("network down");
    return [];
  },
  getStaffTrainingProfile: async () => {
    if (fail.profile) throw new Error("network down");
    return { clearedForInRatio: true };
  },
  getShiftAccountability: async () => [],
});

const named = (name: string | RegExp) =>
  [...document.querySelectorAll("button")].find((el) =>
    typeof name === "string" ? el.textContent?.trim() === name : name.test(el.textContent ?? ""));
const said = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(" | ");

async function type(el: Element | null, value: string) {
  if (!el) throw new Error("field missing");
  const React = await import("react");
  const kind = el.tagName === "TEXTAREA" ? "HTMLTextAreaElement" : el.tagName === "SELECT" ? "HTMLSelectElement" : "HTMLInputElement";
  await React.act(async () => {
    Object.getOwnPropertyDescriptor((dom.window as never as Record<string, { prototype: object }>)[kind].prototype, "value")!
      .set!.call(el, value);
    el.dispatchEvent(new dom.window.Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
  await settle(3);
}
async function giveReason() {
  const field = document.querySelector("textarea");
  if (field) await type(field, "Working beside senior staff");
}

type Surface = {
  save: string;
  open: () => Promise<void>;
  pick: (who: "Test DSP" | "Test Nurse") => Promise<void>;
};

const phoneAssign: Surface = {
  save: "Save shift",
  open: async () => {
    const { default: AddShiftSheet } = await import("../mobile/AddShiftSheet");
    await render(
      <AddShiftSheet api={api} session={session} site={site} facts={DEFAULT_SITE_FACTS} siteNames={[site]}
        staff={staff} weekStart={nextWeek} todayIso={week} onClose={() => {}} onSaved={() => {}} />,
      { api, session, workspace },
    );
  },
  pick: async (who) => {
    await click(document.querySelector('[role="combobox"][aria-label="Who is working"]'));
    await click([...document.querySelectorAll('[role="option"]')].find((el) => el.textContent?.includes(who)));
    await settle();
  },
};
const phoneChange: Surface = {
  save: "Save assignment",
  open: async () => {
    const { default: MobileScheduling } = await import("../mobile/MobileScheduling");
    await render(
      <MobileScheduling {...({ api, session, sites: [site], staff, siteId: "house", onSiteChange: () => {} } as never as
        Parameters<typeof MobileScheduling>[0])} />,
      { api, session, workspace },
    );
    await click(named(/Next week/));
    await settle();
    await click(named("Change"));
  },
  pick: async (who) => {
    await click([...document.querySelectorAll('[role="radio"]')].find((el) => el.textContent?.includes(who)));
    await settle();
  },
};
const desktop = (opener: "Change" | "Add someone"): Surface => ({
  save: "Save coverage",
  open: async () => {
    const { default: SiteCoverageBoard } = await import("../coverage/SiteCoverageBoard");
    await render(<SiteCoverageBoard siteId="house" />, { api, session, workspace });
    await click(named("Next week"));
    await settle();
    await click(named(opener));
  },
  pick: (who) => type(document.querySelector('select[aria-label="Who is working"]'), who === "Test DSP" ? "dsp1" : "nurse1"),
});

const SURFACES: [string, Surface][] = [
  ["phone Assign a shift", phoneAssign],
  ["phone Change", phoneChange],
  ["desktop Change", desktop("Change")],
  ["desktop Add someone", desktop("Add someone")],
];
const READS: [string, (on: boolean) => void, RegExp][] = [
  ["time off", (on) => { fail.timeOff = on; }, /Approved time off could not be read\. This shift cannot be saved until it can be checked\./],
  ["clearance list", (on) => { fail.list = on; }, /Training clearance could not be read\. This shift cannot be saved until it can be checked\./],
  ["person's clearance", (on) => { fail.profile = on; }, /Training clearance could not be read\. This shift cannot be saved until it can be checked\./],
  ["other shifts", (on) => { fail.shifts = on; }, /Other shifts could not be read\. This shift cannot be saved until they can be checked\./],
];

for (const [name, surface] of SURFACES) {
  test(`${name}: saves when every check was read`, async () => {
    await surface.open();
    await surface.pick("Test DSP");
    await giveReason();
    assert.doesNotMatch(said(), /could not be read/);
    await click(named(surface.save));
    assert.equal(saved.length, 1);
  });

  for (const [read, set, words] of READS) {
    // The phone's Change sheet reads clearance for the picked person only, and
    // its page shows no cards at all without the shifts (tested below).
    if (surface === phoneChange && (read === "clearance list" || read === "other shifts")) continue;
    test(`${name}: an unreadable ${read} refuses the save until it is read`, async () => {
      set(true);
      await surface.open();
      await surface.pick("Test DSP");
      await giveReason();
      assert.match(said(), words);
      assert.equal(named(surface.save)!.disabled, true, "Save is off");
      await click(named(surface.save));
      assert.deepEqual(saved, []);

      // Still failing: still refused.
      await click(named("Try again"));
      await settle();
      assert.match(said(), words);
      assert.equal(named(surface.save)!.disabled, true);

      set(false);
      await click(named("Try again"));
      await settle();
      assert.doesNotMatch(said(), /could not be read/);
      await giveReason();
      await click(named(surface.save));
      assert.equal(saved.length, 1, "saved once the read worked");
      await closeScreen();
    });
  }
}

test("phone Change: shifts that stop loading refuse the save", async () => {
  await phoneChange.open();
  await click(named("Cancel"));
  fail.shifts = true;
  await click(named(/This week/));
  await settle();
  await click(named(/Next week/));
  await settle();
  // The last cards read stay on screen, so Change can still be opened.
  await click(named("Change"));
  await phoneChange.pick("Test DSP");
  await giveReason();
  assert.match(said(), /Other shifts could not be read/);
  assert.equal(named("Save assignment")!.disabled, true);
});

test("clearance is only needed for a DSP: a nurse can still be saved", async () => {
  fail.list = true;
  fail.profile = true;
  for (const surface of [phoneAssign, phoneChange, desktop("Change")]) {
    saved = [];
    await surface.open();
    await surface.pick("Test Nurse");
    await giveReason();
    await click(named(surface.save));
    assert.equal(saved.length, 1);
    await closeScreen();
  }
});

test("desktop: the refusal also covers a shift held by someone no longer on the staff list", async () => {
  fail.timeOff = true;
  await desktop("Change").open(); // still held by "other"
  await type(document.querySelector('input[aria-label="Shift starts"]'), "07:00");
  await giveReason();
  assert.match(said(), /Approved time off could not be read/);
  assert.equal(named("Save coverage")!.disabled, true);
});

test("desktop: a week is not filled or copied while a check cannot be read", async () => {
  for (const [, set] of READS.filter(([read]) => read !== "person's clearance")) {
    set(true);
    await desktop("Change").open();
    await click(named("Cancel"));
    for (const bulk of ["Fill open hours", "Use last week"]) {
      await click(named(bulk));
      await settle();
      assert.match(said(), /could not be read\. No shifts can be added until/);
    }
    assert.deepEqual(saved, []);
    set(false);
    await click(named("Try again"));
    await settle();
    assert.doesNotMatch(said(), /could not be read/);
    await closeScreen();
  }
});

for (const [name, surface, startLabel] of [
  ["phone Assign a shift", phoneAssign, null],
  ["desktop Add someone", desktop("Add someone"), "Shift starts"],
] as const) {
  test(`${name}: a typed reason is cleared when the time changes`, async () => {
    await surface.open();
    await surface.pick("Test DSP");
    const field = () => document.querySelector("textarea");
    assert.ok(field(), "these checks ask for a reason");
    await giveReason();
    assert.equal(named(surface.save)!.disabled, false);
    await type(document.querySelector(startLabel ? `input[aria-label="${startLabel}"]` : 'input[type="time"]'), "07:00");
    assert.equal(field()!.value, "");
    await click(named(surface.save));
    assert.deepEqual(saved, [], "the old reason does not cover the new time");
  });
}

// Correcting a shift that is over asks one question, and only a double booking
// stops it, so only the other shifts have to be read.
// T806: a shift being added is not a correction of one, so its button says so.
const corrections: [string, () => Promise<void>, Surface["pick"], string][] = [
  ["phone Assign a shift", async () => {
    const { default: AddShiftSheet } = await import("../mobile/AddShiftSheet");
    await render(
      <AddShiftSheet api={api} session={session} site={site} facts={DEFAULT_SITE_FACTS} siteNames={[site]}
        staff={staff} weekStart={lastWeek} todayIso={week} onClose={() => {}} onSaved={() => {}} />,
      { api, session, workspace },
    );
  }, phoneAssign.pick, "Save past shift"],
  ["desktop Add someone to a past shift", async () => {
    const { default: SiteCoverageBoard } = await import("../coverage/SiteCoverageBoard");
    await render(<SiteCoverageBoard siteId="house" />, { api, session, workspace });
    await click(named(/Prev(ious)? week/));
    await settle();
    await click(named("Add someone"));
  }, desktop("Add someone").pick, "Save past shift"],
  ["phone Correct past shift", async () => {
    const { default: MobileScheduling } = await import("../mobile/MobileScheduling");
    await render(
      <MobileScheduling {...({ api, session, sites: [site], staff, siteId: "house", onSiteChange: () => {} } as never as
        Parameters<typeof MobileScheduling>[0])} />,
      { api, session, workspace },
    );
    await click(named(/Prev(ious)? week/));
    await settle();
    await click(named("Correct past shift"));
  }, phoneChange.pick, "Save correction"],
  ["desktop Correct past shift", async () => {
    const { default: SiteCoverageBoard } = await import("../coverage/SiteCoverageBoard");
    await render(<SiteCoverageBoard siteId="house" />, { api, session, workspace });
    await click(named(/Prev(ious)? week/));
    await settle();
    await click(named("Correct past shift"));
  }, desktop("Change").pick, "Save correction"],
];
for (const [name, open, pick, saveLabel] of corrections) {
  test(`${name}: a correction is saved when time off and clearance cannot be read`, async () => {
    shifts = [past];
    Object.assign(fail, { timeOff: true, list: true, profile: true });
    await open();
    await pick("Test DSP");
    await giveReason();
    assert.doesNotMatch(said(), /This shift cannot be saved/);
    await click(named(saveLabel));
    assert.equal(saved.length, 1);
  });

  // The phone's Correct past shift changes the person only, and it
  // shows no cards at all when its first read of the shifts fails.
  if (name === "phone Correct past shift") continue;
  test(`${name}: the reason for a correction is kept when the time changes`, async () => {
    shifts = name.startsWith("desktop") ? [past] : [];
    await open();
    await pick("Test DSP");
    await giveReason();
    await type(document.querySelectorAll('[role="dialog"] input[type="time"]')[0], "07:00");
    assert.equal(document.querySelector("textarea")!.value, "Working beside senior staff");
    await click(named(saveLabel));
    assert.equal(saved.length, 1);
  });
  test(`${name}: a correction is refused while the other shifts cannot be read`, async () => {
    shifts = [past];
    Object.assign(fail, { shifts: true, timeOff: true });
    await open();
    await pick("Test DSP");
    await giveReason();
    assert.match(said(), /Other shifts could not be read\. This shift cannot be saved until they can be checked\./);
    assert.equal(named(saveLabel)!.disabled, true);
    fail.shifts = false;
    await click(named("Try again"));
    await settle();
    await giveReason();
    await click(named(saveLabel));
    assert.equal(saved.length, 1);
  });
}

test("the refusal names every check that could not be read", () => {
  assert.equal(unreadChecksMessage({ shifts: false, timeOff: false, clearance: false }), null);
  assert.equal(
    unreadChecksMessage({ shifts: true, timeOff: true, clearance: true }),
    "Other shifts, approved time off and training clearance could not be read. This shift cannot be saved until they can be checked.",
  );
});
