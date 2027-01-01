/**
 * Saving an allergy on the chart. Every surface that shows allergies or
 * "Do not give" shows the saved result straight away, in both directions,
 * without waiting for (or depending on) the workspace reload, and going back
 * from the matching-medication question leaves Save ready to press again.
 * The real chart, data provider and local api; only the reload is held, the
 * way a slow connection holds it.
 */
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { DataContextValue } from "../data/DataProvider";
import { DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";

const PERSON = "00000000-0000-4000-8000-000000000101";
const MED = "Levetiracetam";

describe("an allergy saved on the chart shows everywhere at once", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let React: typeof import("react");
  let ui: { [name: string]: import("react").ComponentType<never> };
  let proto: Record<string, unknown>;
  let load: (...args: unknown[]) => Promise<unknown>;
  let ctx: DataContextValue;
  /** How a workspace reload ends while a test holds it. */
  let reload: "answers" | "waits" | "fails" = "answers";
  let reloads = 0;
  let release: (() => void)[] = [];

  before(async () => {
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
    proto = LocalApi.prototype as unknown as Record<string, unknown>;
    load = proto.loadWorkspace as typeof load;
    proto.loadWorkspace = async function (this: unknown, ...args: unknown[]) {
      // What the server held when the read started, however late it answers.
      const view = structuredClone(await load.apply(this, args));
      reloads += 1;
      if (reload === "fails") throw new Error("Could not load the agency workspace.");
      if (reload === "waits") await new Promise<void>((resolve) => release.push(resolve));
      return view;
    };
    ui = {
      DataProvider: data.DataProvider as never,
      Chart: (await import("./IndividualChart")).default as never,
      Ask: (await import("../components/ConfirmDialog")).ConfirmDialogHost as never,
      Probe: () => {
        ctx = data.useData();
        return ctx.workspace ? React.createElement(ui.Chart, { individualId: PERSON, onBack: () => {} } as never) : null;
      },
    };
  });

  after(() => {
    proto.loadWorkspace = load;
    dom.window.close();
  });

  const settle = (ms = 150) => rtl.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  const press = async (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
    assert.ok(Boolean(button), `button ${name}`);
    assert.equal(button!.disabled, false, `${name} can be pressed`);
    await rtl.act(async () => { rtl.fireEvent.click(button!); });
    await settle();
  };
  const saveButton = () => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save allergies");
  const allergyCard = () => document.querySelector(".allergy-card")!.textContent!;
  /** The medication board, the on-hand list and the MAR, each by its own text. */
  const surfaces = () => ({
    board: [...document.querySelectorAll("#chart-meds > article")].find((row) => row.textContent!.includes(MED))?.textContent ?? "",
    mar: document.querySelector(".mar-list")?.textContent ?? "",
    onHand: [...document.querySelectorAll("#chart-meds section article")].find((row) => row.textContent!.includes(MED))?.textContent ?? "",
  });
  const typeAllergen = async () => {
    await press("Edit allergies");
    await press("Add allergen");
    const rows = document.querySelectorAll<HTMLInputElement>("fieldset.allergy-row");
    await rtl.act(async () => {
      rtl.fireEvent.change(rows[rows.length - 1].querySelector("input")!, { target: { value: MED } });
    });
  };
  const removeAllergen = async () => {
    await press("Edit allergies");
    const row = [...document.querySelectorAll("fieldset.allergy-row")].find((item) => item.querySelector("input")!.value === MED);
    assert.ok(Boolean(row), "the editor opens with the saved allergy");
    await rtl.act(async () => {
      rtl.fireEvent.click([...row!.querySelectorAll("button")].find((b) => b.textContent!.trim() === "Remove")!);
    });
    await press("Save allergies");
  };
  const letReloadsAnswer = async () => {
    reload = "answers";
    release.splice(0).forEach((go) => go());
    await settle();
  };

  beforeEach(async () => {
    reload = "answers";
    release = [];
    localStorage.clear();
    rtl.render(
      React.createElement(ui.DataProvider, null as never, React.createElement(ui.Probe), React.createElement(ui.Ask)),
    );
    await settle();
    await rtl.act(async () => {
      await ctx.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_NURSE_USERNAME, password: DEMO_PASSWORD });
    });
    // The demo store outlives a test: start each one without the allergy.
    const onFile = ctx.workspace!.individuals.find((row) => row.id === PERSON)!.profile!.allergies;
    await rtl.act(async () => {
      await ctx.api.updateIndividualAllergies(PERSON, onFile.filter((row) => row.allergen !== MED));
      await ctx.refresh();
    });
    await settle(300);
    assert.doesNotMatch(allergyCard(), new RegExp(MED), "not on the chart yet");
    reloads = 0;
  });
  afterEach(async () => {
    await letReloadsAnswer();
    rtl.cleanup();
    document.body.replaceChildren();
  });

  it("going back leaves the typed allergy ready to save again, and reloads nothing", async () => {
    reload = "waits";
    await typeAllergen();
    await press("Save allergies");
    await press("Go back");
    assert.equal(saveButton()!.disabled, false, "the editor still holds an unsaved allergy, so Save is ready");
    assert.equal(reloads, 0, "nothing was saved, so there is nothing to read again");
    await press("Save allergies");
    await press("Save the allergy");
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`));
  });

  it("a saved allergy, then its removal, shows on every surface before the reload answers", async () => {
    reload = "waits";
    await typeAllergen();
    await press("Save allergies");
    await press("Save the allergy");
    assert.equal(Boolean(saveButton()), false, "the editor closed");
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`));
    for (const [place, text] of Object.entries(surfaces())) assert.match(text, /Do not give/, place);
    const rosterRow = ctx.workspace!.individuals.find((row) => row.id === PERSON)!;
    assert.ok(rosterRow.profile!.allergies.some((row) => row.allergen === MED), "the phone MAR's person row");

    await removeAllergen();
    assert.equal(Boolean(saveButton()), false, "the editor closed");
    assert.doesNotMatch(allergyCard(), new RegExp(MED));
    for (const [place, text] of Object.entries(surfaces())) {
      assert.match(text, new RegExp(MED), place);
      assert.doesNotMatch(text, /Do not give/, place);
    }
  });

  it("a reload that started before the save cannot bring the old list back", async () => {
    reload = "waits";
    await rtl.act(async () => { void ctx.refresh().catch(() => {}); });
    await typeAllergen();
    await press("Save allergies");
    await press("Save the allergy");
    release.shift()!(); // the older read answers, without the allergy
    await settle();
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`));
    await letReloadsAnswer();
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`), "and the reload agrees");
  });

  it("a reload that fails does not hide a saved allergy or report it unsaved", async () => {
    reload = "fails";
    await typeAllergen();
    await press("Save allergies");
    await press("Save the allergy");
    assert.equal(Boolean(saveButton()), false, "the editor closed");
    assert.match(allergyCard(), new RegExp(`${MED} \\(active\\)`));
    assert.match(surfaces().board, /Do not give/);
    assert.doesNotMatch(document.body.textContent!, /Could not load the agency workspace/);
  });
});
