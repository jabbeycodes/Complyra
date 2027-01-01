/**
 * The Pay settings card: HR sees who carries what before anything changes,
 * confirms once, and a finished year shows its record instead of a button.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { HrStore } from "../../data/hrStore";
import type { LeaveCarryoverPreview } from "../../data/leaveCarryover";

let dom: JSDOM;
let rtl: typeof import("@testing-library/react");
let Card: typeof import("./LeaveCarryoverCard").LeaveCarryoverCard;
const names = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "MutationObserver"] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://example.invalid" });
  for (const name of names) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: name === "window" ? dom.window : dom.window[name as "document"], configurable: true, writable: true });
  }
  rtl = await import("@testing-library/react");
  Card = (await import("./LeaveCarryoverCard")).LeaveCarryoverCard;
});
after(() => {
  for (const name of names) {
    const was = saved.get(name);
    if (was) Object.defineProperty(globalThis, name, was);
    else delete (globalThis as Record<string, unknown>)[name];
  }
  dom.window.close();
});

const view = (over: Partial<LeaveCarryoverPreview> = {}): LeaveCarryoverPreview => ({
  basis: "calendar_year",
  year: 2027,
  run: null,
  canRun: true,
  fingerprint: "print-1",
  lines: [
    { staffId: "s1", staffName: "Staff One", leaveType: "pto", startsOn: "2027-01-01", balance: 100, carried: 40, forfeited: 60, balanceAfter: 45 },
    { staffId: "s2", staffName: "Staff Two", leaveType: "pto", startsOn: "2027-01-01", balance: 12.5, carried: 12.5, forfeited: 0, balanceAfter: -3 },
  ],
  ...over,
});

function show(preview: LeaveCarryoverPreview, run?: HrStore["runLeaveCarryover"], policyActive = true) {
  let current = preview;
  const store = {
    listAccrualPolicies: async () => [{ active: policyActive, leaveType: "pto", carryoverBasis: "calendar_year" }],
    previewLeaveCarryover: async () => current,
    runLeaveCarryover: run ?? (async () => {
      const done = { people: 2, carriedHours: 52.5, forfeitedHours: 60, ranAt: "2027-01-05T03:00:00Z", ranBy: "HR Person" };
      current = view({ run: done, canRun: false, lines: [] });
      return done;
    }),
  } as unknown as HrStore;
  return rtl.render(<Card store={store} staffList={[]} />);
}

test("lists each person's hours, asks once, then shows the record", async () => {
  const ui = show(view());
  await ui.findByText("Staff One");
  assert.ok(ui.getByText(/100 hours. Keeps 40, loses 60./));
  assert.ok(ui.getByText(/12.5 hours. Keeps all of it./));
  assert.ok(ui.getByText(/Will be 3 hours below zero/), "someone already past the limit is pointed out before the run");
  rtl.fireEvent.click(ui.getByRole("button", { name: "Run 2027 carryover" }));
  assert.ok(ui.getByText(/2 people keep 52.5 hours. 60 hours are removed. This can be done only once for 2027./));
  rtl.fireEvent.click(ui.getByRole("button", { name: "Yes, run it" }));
  await ui.findByText(/Done for 2027/);
  assert.ok(ui.getByText(/HR Person ran it on Jan 4, 2027/), "9 PM Central is still January 4, though the UTC date is the 5th");
  assert.equal(ui.queryByRole("button", { name: /Run 2027/ }), null);
  ui.unmount();
});

test("a look ahead has no run button", async () => {
  const ui = show(view({ canRun: false }));
  await ui.findByText(/You can run it from January 1, 2027/);
  assert.equal(ui.queryByRole("button", { name: /Run 2027/ }), null);
  ui.unmount();
});

test("the short anniversary button still names what it runs", async () => {
  const ui = show(view({ basis: "anniversary" }));
  const button = await ui.findByRole("button", { name: "Run carryover for work anniversaries" });
  assert.equal(button.textContent?.trim(), "Run carryover");
  ui.unmount();
});

test("with the only policy turned off, HR still sees the list, and that the limit is the last policy's", async () => {
  const [first, second] = view().lines;
  const ui = show(view({ lines: [{ ...first, policyActive: false, policyStartsOn: "2026-01-01" }, { ...second, policyActive: true, policyStartsOn: "2026-01-01" }] }), undefined, false);
  await ui.findByText(/100 hours. Keeps 40, loses 60./);
  assert.equal(ui.getAllByText("Limit from the last policy (started Jan 1, 2026), now inactive.").length, 1, "only on the line it applies to");
  assert.equal(ui.queryByText(/Add an accrual policy first/), null);
  ui.unmount();
});

test("a refused run says why and reloads the list", async () => {
  const ui = show(view(), async () => {
    throw new Error("Leave balances changed since you opened this list. Check the new list, then try again.");
  });
  rtl.fireEvent.click(await ui.findByRole("button", { name: "Run 2027 carryover" }));
  rtl.fireEvent.click(ui.getByRole("button", { name: "Yes, run it" }));
  assert.match((await ui.findByRole("alert")).textContent ?? "", /balances changed/);
  assert.ok(await ui.findByRole("button", { name: "Run 2027 carryover" }));
  ui.unmount();
});
