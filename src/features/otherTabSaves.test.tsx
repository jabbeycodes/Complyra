/**
 * The chart and the phone MAR while another tab of the same person saves. The
 * real screens, data provider and local api; the other tab is a second api on
 * the same store plus the message it sends. What was saved shows here without
 * a reload, and what is being typed here stays.
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { DataContextValue } from "../data/DataProvider";
import type { ComplyraApi } from "../data/localApi";
import type { Allergy } from "../data/planStack";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";

const PERSON = "00000000-0000-4000-8000-000000000101";
const MED = "Levetiracetam";
/** 8:30 in the morning, Central: the 8:00 dose is open. */
const NOW = new Date("2026-09-12T13:30:00.000Z");
const DAY = "2026-09-12";

describe("another tab saves", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let React: typeof import("react");
  let ui: { [name: string]: import("react").ComponentType<never> };
  let ctx: DataContextValue;
  let otherApi: ComplyraApi;
  let otherTab: BroadcastChannel;
  let screen: "chart" | "phone" | "settings" = "chart";

  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
    // Node builds MessageEvent on first use, from the Event of that moment. Used
    // first after Event becomes jsdom's, its BroadcastChannel refuses every message.
    void globalThis.MessageEvent;
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://app.example.test/" });
    const win = dom.window as unknown as Record<string, unknown>;
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    for (const name of [
      "document", "navigator", "localStorage", "sessionStorage", "HTMLElement", "HTMLCanvasElement", "Element", "Node",
      "ShadowRoot", "DocumentFragment", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement", "HTMLOptionElement",
      "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent",
      "InputEvent", "SubmitEvent", "NodeFilter", "Text",
    ]) setGlobal(name, win[name]);
    setGlobal("window", dom.window);
    for (const name of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
      setGlobal(name, (win[name] as () => void).bind(dom.window));
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = dom.window.Element.prototype as unknown as Record<string, unknown>;
    element.getAnimations = () => [];
    element.scrollIntoView = () => {};
    element.checkVisibility = () => true;
    element.showPopover = () => {};
    element.hidePopover = () => {};
    const matchMedia = (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    setGlobal("matchMedia", matchMedia);
    win.matchMedia = matchMedia;
    win.scrollTo = () => {};
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });

    rtl = await import("@testing-library/react");
    React = await import("react");
    const data = await import("../data/DataProvider");
    const { LocalApi } = await import("../data/localApi");
    otherApi = new LocalApi();
    ui = {
      DataProvider: data.DataProvider as never,
      Chart: (await import("./IndividualChart")).default as never,
      Phone: (await import("./mobile/MobileMar")).default as never,
      DueDays: (await import("./MonthlyDueSettings")).default as never,
      Ask: (await import("../components/ConfirmDialog")).ConfirmDialogHost as never,
      Probe: () => {
        ctx = data.useData();
        if (!ctx.workspace || !ctx.session) return null;
        if (screen === "settings") return React.createElement(ui.DueDays, { onSaved: () => {} } as never);
        if (screen === "chart") return React.createElement(ui.Chart, { individualId: PERSON, onBack: () => {} } as never);
        const people = ctx.workspace.individuals.filter((row) => row.id === PERSON);
        return React.createElement(ui.Phone, { api: ctx.api, session: ctx.session, people, onOpenChart: () => {} } as never);
      },
    };
  });

  after(() => {
    mock.timers.reset();
    dom.window.close();
  });

  const settle = (ms = 200) => rtl.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  const button = (name: string | RegExp, within: ParentNode = document) =>
    [...within.querySelectorAll("button")].find((b) =>
      typeof name === "string" ? b.textContent?.trim() === name : name.test(b.textContent ?? ""));
  const press = async (name: string | RegExp, within?: ParentNode) => {
    const found = button(name, within);
    assert.ok(Boolean(found), `button ${name}`);
    await rtl.act(async () => { rtl.fireEvent.click(found!); });
    await settle();
  };
  const type = (field: Element, value: string) =>
    rtl.act(async () => { rtl.fireEvent.change(field, { target: { value } }); });
  const tell = async (kind: "workspace" | "doses") => {
    otherTab.postMessage({ kind, who: `${ctx.session!.agencyId}:${ctx.session!.userId}` });
    await settle();
  };
  /** What is saved, whatever this tab shows. */
  const onFile = async () =>
    (await otherApi.loadWorkspace(ctx.session!)).individuals.find((row) => row.id === PERSON)!.profile!.allergies;
  const saveAllergiesElsewhere = async (change: (rows: Allergy[]) => Allergy[]) => {
    const medicationIds = (await otherApi.getMedInventory(PERSON)).map((view) => view.medicationId);
    await otherApi.updateIndividualAllergies(PERSON, change(await onFile()), { confirmedMedicationIds: medicationIds });
    await tell("workspace");
  };
  const add = (allergen: string) => (rows: Allergy[]): Allergy[] =>
    [...rows, { allergen, reaction: "", status: "active" }];
  const allergyCard = () => document.querySelector(".allergy-card")!.textContent!;
  const surfaces = () => ({
    board: [...document.querySelectorAll("#chart-meds > article")].find((row) => row.textContent!.includes(MED))?.textContent ?? "",
    mar: document.querySelector(".mar-list")?.textContent ?? "",
    onHand: [...document.querySelectorAll("#chart-meds section article")].find((row) => row.textContent!.includes(MED))?.textContent ?? "",
  });
  const marRow = () => [...document.querySelectorAll(".mar-list li")].find((row) => row.textContent!.includes(MED))!;
  const typed = () => [...document.querySelectorAll<HTMLInputElement>("fieldset.allergy-row")].map((row) => row.querySelector("input")!.value);

  async function open(next: typeof screen) {
    screen = next;
    rtl.render(React.createElement(ui.DataProvider, null as never, React.createElement(ui.Probe), React.createElement(ui.Ask)));
    await settle();
    await rtl.act(async () => {
      await ctx.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_NURSE_USERNAME, password: DEMO_PASSWORD });
    });
    await rtl.act(async () => {
      await ctx.api.updateIndividualAllergies(PERSON, (await onFile()).filter((row) => row.allergen !== MED && row.allergen !== "Latex gloves"));
      await ctx.refresh();
    });
    await settle(300);
  }
  beforeEach(() => {
    localStorage.clear();
    otherTab = new BroadcastChannel("complyrer-saved");
  });
  afterEach(() => {
    otherTab.close();
    rtl.cleanup();
    document.body.replaceChildren();
  });

  it("an allergy shows on the card, the board, the on-hand list and the MAR, and clears again", async () => {
    await open("chart");
    assert.doesNotMatch(allergyCard(), new RegExp(MED));
    await saveAllergiesElsewhere(add(MED));
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`));
    for (const [place, text] of Object.entries(surfaces())) assert.match(text, /Do not give/, place);

    await saveAllergiesElsewhere((rows) => rows.filter((row) => row.allergen !== MED));
    assert.doesNotMatch(allergyCard(), new RegExp(MED));
    for (const [place, text] of Object.entries(surfaces())) {
      assert.match(text, new RegExp(MED), place);
      assert.doesNotMatch(text, /Do not give/, place);
    }
  });

  it("a dose form that is open keeps what was typed, and shows the new warning", async () => {
    await open("chart");
    await press("Refused", marRow());
    const reason = marRow().querySelector("textarea, input[type=text], input:not([type])")!;
    assert.ok(Boolean(reason), "the reason field");
    await type(reason, "Spat it out");
    await saveAllergiesElsewhere(add(MED));
    assert.match(marRow().textContent!, /Do not give/);
    const after = marRow().querySelector<HTMLInputElement>("textarea, input[type=text], input:not([type])");
    assert.equal(after?.value, "Spat it out");
  });

  it("an allergy being typed stays, the one saved elsewhere joins it, and Save keeps both", async () => {
    await open("chart");
    await press("Edit allergies");
    await press("Add allergen");
    const rows = document.querySelectorAll("fieldset.allergy-row");
    await type(rows[rows.length - 1].querySelector("input")!, "Latex gloves");
    await saveAllergiesElsewhere(add(MED));
    assert.ok(typed().includes("Latex gloves"), "still typed");
    assert.ok(typed().includes(MED), "and the other one can be seen");
    await press("Save allergies");
    const saved = (await onFile()).map((row) => row.allergen);
    assert.ok(saved.includes("Latex gloves") && saved.includes(MED), saved.join(", "));
  });

  it("an open editor nobody typed in never puts the old list back", async () => {
    await open("chart");
    await press("Edit allergies");
    await saveAllergiesElsewhere(add(MED));
    await press("Save allergies");
    assert.ok((await onFile()).some((row) => row.allergen === MED), "the allergy is still on file");
  });

  it("a dose given in another tab no longer reads Not marked on the chart", async () => {
    await open("chart");
    assert.match(marRow().textContent!, /Not marked/);
    const med = (await otherApi.getMedInventory(PERSON)).find((view) => view.medicationName === MED)!;
    await otherApi.markMedDose({ medicationId: med.medicationId, doseDate: DAY, doseTime: med.doseTimes[0], status: "refused" });
    await tell("doses");
    assert.doesNotMatch(marRow().textContent!, /Not marked/);
    assert.match(marRow().textContent!, /Refused/);
  });

  it("the phone MAR shows the warning, on the pass and in a dose form already open", async () => {
    await open("phone");
    await press(new RegExp(ctx.workspace!.individuals.find((row) => row.id === PERSON)!.name));
    await press("Scheduled");
    const list = () => document.querySelector(".msh-mar")!.textContent!;
    assert.match(list(), new RegExp(MED));
    assert.doesNotMatch(list(), /Do not give/);
    await saveAllergiesElsewhere(add(MED));
    assert.match(list(), /Do not give/);
    await saveAllergiesElsewhere((rows) => rows.filter((row) => row.allergen !== MED));
    assert.doesNotMatch(list(), /Do not give/);

    // The last pass of the day: another test records the morning one.
    const passes = [...document.querySelectorAll<HTMLButtonElement>(".msh-tl-button")].filter((b) => b.textContent!.includes(MED));
    await rtl.act(async () => { rtl.fireEvent.click(passes.at(-1)!); });
    await settle();
    const dose = [...document.querySelectorAll<HTMLButtonElement>(".msh-med-main")].find((b) => b.textContent!.includes(MED));
    assert.equal(dose?.disabled, false, "a dose that can be recorded");
    await rtl.act(async () => { rtl.fireEvent.click(dose!); });
    await settle();
    const box = document.querySelector<HTMLInputElement>("form.msh-form input[type=checkbox]")!;
    await rtl.act(async () => { rtl.fireEvent.click(box); });
    await saveAllergiesElsewhere(add(MED));
    assert.match(document.querySelector("form.msh-form")!.textContent!, /Do not give/);
    assert.equal(document.querySelector<HTMLInputElement>("form.msh-form input[type=checkbox]")!.checked, true);
  });

  it("a settings form follows the saved days until someone types in it", async () => {
    await open("settings");
    await rtl.act(async () => {
      await ctx.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
    });
    await settle();
    const day = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
    const save = async (equipmentDay: number) => {
      await otherApi.updateMonthlyDueSettings({ equipmentDay, drillDay: 9, safetyDay: 9 });
      await tell("workspace");
    };
    await save(11);
    assert.equal(day("Adaptive equipment due day").value, "11");
    await type(day("Emergency drills due day"), "15");
    await save(12);
    assert.equal(day("Emergency drills due day").value, "15");
  });

  it("a read begun for another tab's save cannot put back a dose just recorded here", async () => {
    // The next morning: its 8:00 dose is nobody's yet.
    mock.timers.setTime(NOW.getTime() + 86_400_000);
    await open("chart");
    assert.match(marRow().textContent!, /Not marked/);
    const proto = Object.getPrototypeOf(otherApi) as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const read = proto.getMedDoseMarks;
    let release = () => {};
    proto.getMedDoseMarks = async function (this: unknown, ...args: unknown[]) {
      proto.getMedDoseMarks = read;
      const rows = structuredClone(await read.apply(this, args));
      await new Promise<void>((resolve) => { release = resolve; });
      return rows;
    };
    try {
      await tell("doses");
      await press("Given", marRow());
      assert.match(marRow().textContent!, /Given/);
      assert.doesNotMatch(marRow().textContent!, /Not marked/);
    } finally {
      proto.getMedDoseMarks = read;
      release();
    }
    await settle();
    assert.doesNotMatch(marRow().textContent!, /Not marked/);
  });
});
