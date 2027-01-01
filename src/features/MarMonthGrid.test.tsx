import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { MedDoseMark, MedInventoryView, PrnDoseLog, SessionUser } from "../data/types";

/**
 * The MAR month grid, rendered: rows per med × dose time, codes plus
 * initials in each cell, a cell opens its detail, "Gaps only" narrows the
 * rows, and the chart MAR card switches between Day and Month.
 * A fixed past month keeps every day "past" whatever the run date.
 */
const MONTH = "2020-03";

const SCHEDULED = {
  id: "inv-1",
  agencyId: "a",
  individualId: "ind-1",
  medicationId: "med-1",
  lowThresholdDays: 7,
  doseTimes: ["08:00", "20:00"],
  reorderAcknowledgedOn: null,
  updatedAt: null,
  medicationName: "Simulamine",
  strength: "10 mg",
  kind: "scheduled",
  dosesPerDay: 2,
  quantityOnDelivery: 60,
  deliveredOn: "2020-03-01",
  currentCount: 40,
  daysRemaining: 20,
  reorderPointPills: 14,
  status: "ok",
  alertActive: false,
  prnDosesSinceDelivery: 0,
  deliveries: [],
  doseExceptions: [],
} as MedInventoryView;

const PRN = {
  ...SCHEDULED,
  id: "inv-2",
  medicationId: "med-prn",
  medicationName: "Acetaminophen",
  strength: "500 mg",
  kind: "prn",
  doseTimes: [],
} as MedInventoryView;

const MARKS: MedDoseMark[] = [
  {
    id: "m1",
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-1",
    doseDate: "2020-03-01",
    doseTime: "08:00",
    status: "given",
    markedBy: "u1",
    markedByName: "Dee Staff",
    markedAt: "2020-03-01T14:00:00.000Z",
    late: true,
    lateReason: "Fire drill",
  },
];

const LOGS: PrnDoseLog[] = [
  {
    id: "p1",
    agencyId: "a",
    individualId: "ind-1",
    medicationId: "med-prn",
    givenAt: "2020-03-02T15:00:00.000Z",
    givenOn: "2020-03-02",
    pills: 1,
    reason: "Headache",
    followUp: null,
    givenByName: "Pat Lee",
    givenByUserId: "u2",
    remainingAfter: 10,
  },
];

describe("MAR month grid (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let MarMonthGrid: typeof import("./MarMonthGrid").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    // ui-sdk Toggle (the MAR Day/Month switch) watches fieldsets.
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    MarMonthGrid = (await import("./MarMonthGrid")).default;
  });

  after(() => dom.window.close());

  const session = {
    userId: "u-hm",
    agencyId: "a",
    agencyName: "Fixture Agency",
    roleKey: "house_manager",
    fullName: "Hollis Manager",
    mustChangePassword: true, // skips the rules-store read; defaults apply
  } as unknown as SessionUser;

  function stubApi() {
    const rangeCalls: unknown[][] = [];
    const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
      getMedInventory: async () => [SCHEDULED, PRN],
      getMedDoseMarksInRange: async (...args) => {
        rangeCalls.push(args);
        return MARKS;
      },
      listPrnDoses: async () => LOGS,
      listMedicationOrders: async () => [],
    };
    const api = new Proxy(known, {
      get: (target, prop: string) => target[prop] ?? (async () => []),
    });
    return { api, rangeCalls };
  }

  async function mount(api: unknown, variant: "desktop" | "phone" = "desktop") {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session, workspace: null } as never },
          React.createElement(MarMonthGrid, {
            individualId: "ind-1",
            individualName: "Fixture Person",
            initialMonth: MONTH,
            variant,
          }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    return { container, root };
  }

  it("reads the whole month and draws med × time rows with codes and initials", async () => {
    const { api, rangeCalls } = stubApi();
    const { container, root } = await mount(api);
    assert.deepEqual(rangeCalls[0], ["ind-1", "2020-03-01", "2020-03-31"]);
    const rows = container.querySelectorAll(".mar-month-table tbody tr");
    assert.equal(rows.length, 3);
    const headers = [...container.querySelectorAll(".mar-month-table tbody th")].map((th) => th.textContent);
    assert.ok(headers[0]?.includes("Simulamine 10 mg") && headers[0]?.includes("8:00 AM"));
    assert.ok(headers[2]?.includes("As needed (PRN)"));
    const first = rows[0].querySelectorAll("td")[0];
    assert.ok(first.className.includes("is-given") && first.className.includes("is-late"));
    assert.equal(first.textContent, "GDS");
    // Day 2 of the 8 AM row has nothing recorded: a flagged gap.
    assert.ok(rows[0].querySelectorAll("td")[1].className.includes("is-no_record"));
    // Totals column and the staff key.
    assert.ok(container.textContent?.includes("1/31"));
    assert.ok(container.textContent?.includes("DS Dee Staff"));
    assert.ok(container.textContent?.includes("PL Pat Lee"));
    root.unmount();
  });

  it("opens a cell's detail with who and why", async () => {
    const { api } = stubApi();
    const { container, root } = await mount(api);
    const button = container.querySelector("tbody tr td button") as HTMLButtonElement;
    await React.act(async () => button.click());
    const detail = container.querySelector(".mar-month-detail")?.textContent ?? "";
    assert.match(detail, /Given at 8:00 AM by Dee Staff · Late: Fire drill/);
    root.unmount();
  });

  it("filters to PRN rows", async () => {
    const { api } = stubApi();
    const { container, root } = await mount(api);
    const prn = [...container.querySelectorAll("button")].find((b) => b.textContent === "PRN")!;
    await React.act(async () => prn.click());
    const rows = container.querySelectorAll(".mar-month-table tbody tr");
    assert.equal(rows.length, 1);
    assert.ok(rows[0].textContent?.includes("Acetaminophen"));
    root.unmount();
  });

  it("shows phones one card per medication time with only the days to look at", async () => {
    const { api } = stubApi();
    const { container, root } = await mount(api, "phone");
    const cards = container.querySelectorAll(".mar-month-list > li");
    assert.equal(cards.length, 3);
    const am = cards[0];
    assert.match(am.textContent ?? "", /Simulamine 10 mg/);
    assert.match(am.textContent ?? "", /1\/31given/);
    // Day 1 was given late (listed with its reason); days 2-31 have no record.
    const days = am.querySelectorAll(".mar-month-days li");
    assert.equal(days.length, 31);
    assert.match(days[0].textContent ?? "", /Given late.*Fire drill/);
    assert.match(days[1].textContent ?? "", /No record/);
    // The PRN card lists the day it was given.
    assert.match(cards[2].textContent ?? "", /Given.*Headache/);
    // The grid is still in the page for printing, but marked print-only.
    assert.ok(container.querySelector(".mar-month-scroll.mar-month-print-only"));
    root.unmount();
  });

  it("#100: lists each PRN dose with its reason and result, on screen and in print", async () => {
    const { api } = stubApi();
    const withResult = new Proxy(api, {
      get: (target, prop: string) => prop === "listPrnDoses"
        ? async () => [
            { ...LOGS[0], result: "Headache gone", resultByName: "Dee Staff", resultAt: "2020-03-02T16:00:00.000Z" },
            { ...LOGS[0], id: "p2", givenOn: "2020-03-03", givenAt: "2020-03-03T15:00:00.000Z", reason: "Sore back" },
          ]
        : Reflect.get(target, prop),
    });
    for (const variant of ["desktop", "phone"] as const) {
      const { container, root } = await mount(withResult, variant);
      const list = container.querySelector(".mar-month-prn")!;
      assert.ok(list, `${variant}: the list is there`);
      const rows = [...list.querySelectorAll("tbody tr")].map((row) => row.textContent ?? "");
      assert.equal(rows.length, 2);
      assert.match(rows[0], /Acetaminophen 500 mg.*Pat Lee.*Headache.*Headache gone.*Dee Staff/);
      assert.match(rows[1], /Sore back.*Not recorded/);
      React.act(() => root.unmount());
    }
    const { container, root } = await mount(api);
    const cell = [...container.querySelectorAll("tbody tr.is-prn td button")].find((b) => /Headache/.test(b.getAttribute("aria-label") ?? ""))!;
    await React.act(async () => (cell as HTMLButtonElement).click());
    assert.match(container.querySelector(".mar-month-detail")?.textContent ?? "", /Headache\. Result: not recorded/);
    root.unmount();
  });
});
