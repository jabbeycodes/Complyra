import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Medication } from "../data/chart";
import { projectMedInventory } from "../data/medInventory";
import { centralTodayIso } from "../data/menuRecords";
import type { MedDoseMark, MedInventoryView, PrnDoseLog, SessionUser } from "../data/types";

/**
 * MAR Day, medication journey 2026-12-21:
 *  - T614: Refused / Held / Wasted are chartable outcomes on the Day pass.
 *  - T616: a recorded (e.g. Refused) dose shows no outcome buttons; the
 *    only way in is "Correct this entry", which needs a reason and passes
 *    the mark it saw (baseMarkedAt) so the API archives the old version.
 *  - T617: a PRN medication can be logged from the MAR Day, reason required.
 */

const TODAY = centralTodayIso();

function med(overrides: Partial<Medication>): Medication {
  return {
    id: "med-1",
    agencyId: "a",
    individualId: "ind-1",
    name: "Simulamine",
    strength: "10 mg tablet",
    kind: "scheduled",
    controlled: false,
    pillsPerDay: 2,
    remainingPills: 30,
    lastDeliveryOn: TODAY,
    lastCountdownOn: TODAY,
    ...overrides,
  };
}

function scheduledView(): MedInventoryView {
  const view = projectMedInventory({
    med: med({}),
    inventory: null,
    deliveries: [],
    prnDoses: [],
    doseExceptions: [],
    today: TODAY,
  });
  return { ...view, doseTimes: ["00:00", "00:01"] };
}

function prnView(): MedInventoryView {
  return projectMedInventory({
    med: med({ id: "med-prn", name: "Reliefol", strength: "5 mg", kind: "prn", pillsPerDay: 0 }),
    inventory: null,
    deliveries: [],
    prnDoses: [],
    doseExceptions: [],
    today: TODAY,
  });
}

const REFUSED: MedDoseMark = {
  id: "mark-r",
  agencyId: "a",
  individualId: "ind-1",
  medicationId: "med-1",
  doseDate: TODAY,
  doseTime: "00:00",
  status: "refused",
  markedBy: "u-dsp",
  markedByName: "Dee Staff",
  markedAt: `${TODAY}T06:00:00.000Z`,
};

describe("MAR Day outcomes (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let MarCard: typeof import("./MarCard").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    MarCard = (await import("./MarCard")).default;
  });

  after(() => {
    dom.window.close();
  });

  const session = {
    userId: "u-hm",
    agencyId: "a",
    roleKey: "house_manager",
    name: "Hollis Manager",
    fullName: "Hollis Manager",
  } as unknown as SessionUser;

  type Call = Record<string, unknown>;

  function stubApi(views: MedInventoryView[], initialMarks: MedDoseMark[]) {
    const marks = [...initialMarks];
    const markCalls: Call[] = [];
    const exceptionCalls: Call[] = [];
    const prnCalls: Array<{ medicationId: string; input: Call }> = [];
    const prnLogs: PrnDoseLog[] = [];
    const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
      getMedInventory: async () => views,
      getMedDoseMarks: async (_id: unknown, day: unknown) => marks.filter((m) => m.doseDate === day),
      getMedDoseMarksInRange: async () => marks,
      listPrnDoses: async () => prnLogs,
      markMedDose: async (input: unknown) => {
        const call = input as Call;
        markCalls.push(call);
        const existing = marks.find(
          (m) => m.medicationId === call.medicationId && m.doseTime === call.doseTime && m.doseDate === call.doseDate,
        );
        if (existing) {
          existing.status = call.status as MedDoseMark["status"];
          existing.correctionReason = (call.correctionReason as string) ?? null;
          existing.markedAt = new Date().toISOString();
          existing.markedByName = "Hollis Manager";
          return;
        }
        marks.push({
          id: `mark-${marks.length}`,
          agencyId: "a",
          individualId: "ind-1",
          medicationId: String(call.medicationId),
          doseDate: String(call.doseDate),
          doseTime: String(call.doseTime),
          status: call.status as MedDoseMark["status"],
          markedBy: "u-hm",
          markedByName: "Hollis Manager",
          markedAt: new Date().toISOString(),
        });
      },
      addMedDoseException: async (input: unknown) => {
        exceptionCalls.push(input as Call);
      },
      logPrnDose: async (medicationId: unknown, input: unknown) => {
        prnCalls.push({ medicationId: String(medicationId), input: input as Call });
        prnLogs.push({
          id: `prn-${prnLogs.length}`,
          agencyId: "a",
          individualId: "ind-1",
          medicationId: String(medicationId),
          givenAt: new Date().toISOString(),
          givenOn: TODAY,
          pills: 1,
          reason: String((input as Call).reason),
          followUp: null,
          givenByName: "Hollis Manager",
        } as PrnDoseLog);
      },
      getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
    };
    const api = new Proxy(known, {
      get: (target, prop: string) => target[prop] ?? (async () => []),
    }) as unknown as import("../data/localApi").ComplyraApi;
    return { api, markCalls, exceptionCalls, prnCalls };
  }

  async function mount(api: unknown) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          {
            value: {
              api,
              session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never,
          },
          React.createElement(MarCard, { individualId: "ind-1" }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    return { container, root };
  }

  function buttonIn(scope: Element, text: string): HTMLButtonElement | undefined {
    return [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as
      | HTMLButtonElement
      | undefined;
  }

  async function press(el: HTMLElement | undefined, label: string) {
    assert.ok(el, `expected ${label}`);
    await React.act(async () => {
      el!.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  }

  async function type(input: HTMLInputElement | HTMLTextAreaElement | null, value: string) {
    assert.ok(input, "expected an input");
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!;
    await React.act(async () => {
      setter.call(input, value);
      input!.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  function doseRow(container: HTMLElement, clock: string): Element {
    const row = [...container.querySelectorAll(".mar-list .mar-row")].find((r) =>
      (r.textContent ?? "").includes(clock),
    );
    assert.ok(row, `expected the ${clock} dose row`);
    return row!;
  }

  it("T614: an open dose offers all seven outcomes, and Wasted records the dose plus its supply event", async () => {
    const { api, markCalls, exceptionCalls } = stubApi([scheduledView()], []);
    const { container, root } = await mount(api);
    const row = doseRow(container, "12:01 a.m.");
    for (const label of ["Given", "Refused", "Held", "Wasted", "Missed", "LOA", "On hold"]) {
      assert.ok(buttonIn(row, label), `the open dose offers ${label}`);
    }

    await press(buttonIn(row, "Wasted"), "Wasted");
    const form = doseRow(container, "12:01 a.m.").querySelector(".mar-outcome-form")!;
    assert.ok(form, "Wasted opens the reason form");
    const save = buttonIn(form, "Save Wasted")!;
    assert.equal(save.disabled, true, "no reason, no save");
    await type(form.querySelector("input"), "Dropped on the floor");
    await press(buttonIn(form, "Save Wasted"), "Save Wasted");

    assert.equal(markCalls.length, 1);
    assert.equal(markCalls[0].status, "wasted");
    assert.equal(markCalls[0].baseMarkedAt, undefined, "a first record is not a correction");
    assert.equal(exceptionCalls.length, 1);
    assert.equal(exceptionCalls[0].kind, "wasted");
    assert.equal(exceptionCalls[0].reason, "Dropped on the floor");
    assert.equal(exceptionCalls[0].pillsAffected, 1);
    assert.ok((container.textContent ?? "").includes("Wasted recorded."), container.textContent ?? "");

    await React.act(async () => root.unmount());
    container.remove();
  });

  it("T616: a Refused dose has no outcome buttons; Correct this entry needs a reason and passes the mark it saw", async () => {
    const { api, markCalls } = stubApi([scheduledView()], [{ ...REFUSED }]);
    const { container, root } = await mount(api);
    const row = doseRow(container, "12:00 a.m.");
    assert.ok((row.textContent ?? "").includes("Refused · Dee Staff"), row.textContent ?? "");
    for (const label of ["Given", "Missed", "LOA", "On hold", "Refused", "Held", "Wasted"]) {
      assert.equal(buttonIn(row, label), undefined, `a finalized dose offers no ${label} button`);
    }

    await press(buttonIn(row, "Correct this entry"), "Correct this entry");
    const form = doseRow(container, "12:00 a.m.").querySelector(".mar-outcome-form")!;
    assert.ok(form, "the correction form opens");
    assert.equal(buttonIn(form, "Refused"), undefined, "the current outcome is not offered again");
    await press(buttonIn(form, "Given"), "Given");
    assert.equal(buttonIn(form, "Save correction")!.disabled, true, "no reason, no correction");
    await type(form.querySelector("input"), "Refusal charted on the wrong person");
    await press(buttonIn(form, "Save correction"), "Save correction");

    assert.equal(markCalls.length, 1);
    assert.equal(markCalls[0].status, "given");
    assert.equal(markCalls[0].baseMarkedAt, `${TODAY}T06:00:00.000Z`);
    assert.equal(markCalls[0].correctionReason, "Refusal charted on the wrong person");
    const text = container.textContent ?? "";
    assert.ok(text.includes("Corrected: Refusal charted on the wrong person"), text);
    assert.ok(text.includes("The earlier entry is kept in the history"), text);

    await React.act(async () => root.unmount());
    container.remove();
  });

  it("T617: a PRN medication is logged from the MAR Day with a required reason", async () => {
    const { api, prnCalls } = stubApi([scheduledView(), prnView()], []);
    const { container, root } = await mount(api);
    const prnSection = container.querySelector(".mar-prn")!;
    assert.ok(prnSection, "the MAR Day lists PRN medications");
    assert.ok((prnSection.textContent ?? "").includes("Reliefol"), prnSection.textContent ?? "");
    assert.ok((prnSection.textContent ?? "").includes("No PRN dose logged this day"));

    await press(buttonIn(prnSection, "Log PRN dose"), "Log PRN dose");
    const form = container.querySelector(".mar-prn form")!;
    assert.ok(form, "the PRN form opens");
    const submit = [...form.querySelectorAll("button")].find((b) => b.type === "submit") as HTMLButtonElement;
    assert.equal(submit.disabled, true, "a PRN dose needs a reason");
    await type(form.querySelector("input"), "Headache, asked for it");
    await press(submit, "submit");

    assert.equal(prnCalls.length, 1);
    assert.equal(prnCalls[0].medicationId, "med-prn");
    assert.equal(prnCalls[0].input.reason, "Headache, asked for it");
    const text = container.querySelector(".mar-prn")!.textContent ?? "";
    assert.ok(text.includes("Headache, asked for it"), text);
    assert.ok((container.textContent ?? "").includes("PRN dose logged · Reliefol"));

    await React.act(async () => root.unmount());
    container.remove();
  });

  it("#100: a PRN dose asks for its result, keeps it, and shows who wrote it", async () => {
    const results: unknown[][] = [];
    const { api } = stubApi([prnView()], []);
    const doses = await api.listPrnDoses("ind-1");
    doses.push({
      id: "dose-1", agencyId: "a", individualId: "ind-1", medicationId: "med-prn", givenAt: new Date().toISOString(),
      givenOn: TODAY, pills: 1, reason: "Headache", followUp: "Check at 3", givenByName: "Dee Staff", givenByUserId: "u1", remainingAfter: 4,
    });
    const asking = new Proxy(api, {
      get: (target, prop) => prop === "recordPrnFollowup"
        ? async (...args: unknown[]) => {
            results.push(args);
            Object.assign(doses[0], { result: (args[1] as Call).result, resultByName: "Hollis Manager", resultAt: new Date().toISOString() });
          }
        : Reflect.get(target, prop),
    });
    const { container, root } = await mount(asking);
    const section = container.querySelector(".mar-prn")!;
    assert.match(section.textContent ?? "", /Result not recorded/);
    assert.match(section.textContent ?? "", /Follow-up note: Check at 3/);
    await press(buttonIn(section, "Record result"), "Record result");
    const save = buttonIn(section, "Save result") as HTMLButtonElement;
    assert.equal(save.disabled, true, "a result needs words");
    await type(section.querySelector(".prn-result textarea"), "Headache gone");
    await press(buttonIn(section, "Save result"), "Save result");
    assert.deepEqual(results, [["dose-1", { result: "Headache gone" }]]);
    assert.match(section.textContent ?? "", /Result: Headache gone/);
    assert.match(section.textContent ?? "", /Hollis Manager/);
    assert.ok(!/Result not recorded/.test(section.textContent ?? ""));
    await React.act(async () => root.unmount());
    container.remove();
  });
});
