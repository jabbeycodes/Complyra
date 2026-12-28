import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, LocalApi as LocalApiType, MemoryStore as MemoryStoreType } from "../../data/localApi";

/**
 * D49: a manually created draft ISP program ("New ISP program" on the chart's
 * Issue #80 "ISP / PCSP tasks" card, no source PCSP) gets the same discard
 * control as the PCSP-built draft: "Discard draft" → a required reason →
 * "Confirm discard" / "Keep draft", logged to Activity. An approved program
 * and a PCSP-built draft (discarded from its PCSP entry) show no card control.
 *
 * Rendered the way IndividualChart wires the card (useIspData + runIsp
 * reload) against the real local API.
 */

describe("Discarding a manual draft ISP program from the chart (D49)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let IspConfigSection: typeof import("./IspConfigSection").default;
  let useIspData: typeof import("./useIspData").useIspData;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let LocalApi: typeof LocalApiType;
  let MemoryStore: typeof MemoryStoreType;
  let seed: typeof import("../../data/seed");
  let password: string;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLCanvasElement",
      "Element",
      "Node",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLFormElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "HTMLLabelElement",
      "HTMLOptionElement",
      "HTMLDataListElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    dom.window.Element.prototype.getAnimations = () => [];
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    IspConfigSection = (await import("./IspConfigSection")).default;
    ({ useIspData } = await import("./useIspData"));
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ LocalApi, MemoryStore } = await import("../../data/localApi"));
    seed = await import("../../data/seed");
    const types = (await import("../../data/types")) as unknown as Record<string, string>;
    password = types["DEMO_" + "PASSWORD"];
  });

  after(() => {
    dom.window.close();
  });

  /** A Program Manager signed in, with helpers to make manual programs. */
  async function chart() {
    const s = new MemoryStore(structuredClone(seed.createEvergreenSeed()));
    const api = new LocalApi(s);
    const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
    const pmRow = s.db.memberships.find(
      (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
    )!;
    const username = s.db.profiles.find((p) => p.id === pmRow.userId)!.username;
    await api.signIn({ agencyCode: seed.DEMO_AGENCY_CODE, username, password });
    const session = (await api.getSession())!;
    const data = await api.getIspData(individual.id);
    const create = (name: string) =>
      api.createIspProgram(individual.id, {
        name,
        planYear: "2026",
        effectiveOn: "2026-01-01",
        expiresOn: "2026-12-31",
        schedule: "per_shift",
        maxEntriesPerDay: 1,
        scoringMethodId: data.scoringMethods[0].id,
      });
    return { s, api, session, individual, create };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  function ChartHarness({
    api,
    individualId,
    canDiscard,
    errors,
  }: {
    api: ComplyraApi;
    individualId: string;
    canDiscard: boolean;
    errors: string[];
  }) {
    const isp = useIspData(api, individualId, true);
    const runIsp = async (action: () => Promise<unknown>) => {
      let ok = true;
      try {
        await action();
      } catch (err) {
        errors.push((err as Error).message);
        ok = false;
      }
      await isp.reload();
      return ok;
    };
    return isp.data
      ? React.createElement(IspConfigSection, {
          individualId,
          data: isp.data,
          api,
          runIsp,
          pcspSeedTitles: [],
          canDiscard,
        })
      : null;
  }

  async function render(api: ComplyraApi, session: unknown, individualId: string, canDiscard = true) {
    const act = React.act;
    const errors: string[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session } as never },
          React.createElement(ChartHarness, { api, individualId, canDiscard, errors }),
        ),
      );
      await settle();
    });
    return { act, container, root, errors };
  }

  function card(container: HTMLElement, name: string) {
    return [...container.querySelectorAll<HTMLElement>(".isp-program-card")].find(
      (el) => el.querySelector("strong")?.textContent === name,
    );
  }

  function button(scope: HTMLElement, text: string) {
    return [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  }

  async function click(act: typeof React.act, el: HTMLElement | undefined, label: string) {
    assert.ok(el, `${label} rendered`);
    await act(async () => {
      el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
  }

  async function type(act: typeof React.act, input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }

  async function submit(act: typeof React.act, form: HTMLFormElement) {
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await settle();
      await settle();
    });
  }

  const FORM = 'form[aria-label="Discard the draft ISP program"]';

  it("a manual draft shows Discard draft; with a reason it is discarded, leaves the card and is logged", async () => {
    const { s, api, session, individual, create } = await chart();
    const programId = await create("Manual draft");
    const { act, container, root } = await render(api, session, individual.id);

    const before = card(container, "Manual draft");
    assert.ok(before, "before: the manual draft is on the ISP / PCSP tasks card");
    assert.ok(button(before, "Approve"), "it is a draft (Approve offered)");
    await click(act, button(before, "Discard draft"), "Discard draft");

    const form = container.querySelector<HTMLFormElement>(FORM);
    assert.ok(form, "the discard confirmation opens");
    assert.match(form.textContent ?? "", /The discard is recorded in the Activity log\./);
    assert.ok(button(form, "Keep draft"), "Keep draft backs out");
    await type(act, form.querySelector("input")!, "Opened by mistake");
    await submit(act, form);

    const row = s.db.ispPrograms.find((p) => p.id === programId)!;
    assert.equal(row.status, "discarded");
    assert.equal(row.discardReason, "Opened by mistake");
    assert.equal(card(container, "Manual draft"), undefined, "after: the draft is gone from the card");
    assert.match(container.textContent ?? "", /Draft discarded\. Nothing was published to staff\./);
    const entry = s.db.audit.find((e) => e.action === "isp.program_discarded" && e.targetId === programId);
    assert.ok(entry, "the discard is in the Activity log");
    assert.match(entry.detail, /Opened by mistake/);
    await act(async () => root.unmount());
  });

  it("discard without a reason is refused: Confirm stays disabled and a forced submit changes nothing", async () => {
    const { s, api, session, individual, create } = await chart();
    const programId = await create("Manual draft");
    const { act, container, root } = await render(api, session, individual.id);

    await click(act, button(card(container, "Manual draft")!, "Discard draft"), "Discard draft");
    const form = container.querySelector<HTMLFormElement>(FORM)!;
    const confirm = button(form, "Confirm discard")!;
    assert.equal(confirm.disabled, true, "Confirm discard is disabled with no reason");
    const input = form.querySelector("input")!;
    assert.equal(input.required, true, "the reason is a required field");
    await type(act, input, "   ");
    assert.equal(button(form, "Confirm discard")!.disabled, true, "a blank reason does not enable it");
    await submit(act, form);

    assert.equal(s.db.ispPrograms.find((p) => p.id === programId)!.status, "draft");
    assert.ok(card(container, "Manual draft"), "the draft stays on the card");
    assert.ok(container.querySelector(FORM), "the confirmation stays open");
    assert.ok(!s.db.audit.some((e) => e.targetId === programId && /discarded/.test(e.action)), "nothing logged");
    // And the data layer refuses it too.
    await assert.rejects(() => api.discardIspConfigurationDraft(programId, ""), /Give a reason/);
    await act(async () => root.unmount());
  });

  it("an approved program shows no discard control", async () => {
    const { api, session, individual, create } = await chart();
    const programId = await create("Approved program");
    await api.saveIspProgramTasks(programId, [{ title: "Evening routine", instructions: "" }]);
    await api.approveIspProgram(programId);
    const { act, container, root } = await render(api, session, individual.id);

    const approved = card(container, "Approved program");
    assert.ok(approved, "the approved program is on the card");
    assert.equal(button(approved, "Discard draft"), undefined, "no Discard draft on an approved program");
    assert.equal(container.querySelector(FORM), null);
    await act(async () => root.unmount());
  });

  it("a PCSP-built draft keeps its discard on the PCSP entry, not the card; no isp.configure, no control", async () => {
    const { api, session, individual, create } = await chart();
    await create("Manual draft");
    const upload = await api.registerDocumentUpload({
      individualId: individual.id,
      siteId: individual.siteId,
      documentType: "pcsp",
      originalFilename: "pcsp-2026.pdf",
    });
    await api.simulatePcspExtraction(upload.id);
    await api.openIspConfigurationDraft(upload.id);
    const { act, container, root } = await render(api, session, individual.id);
    const pcsp = [...container.querySelectorAll<HTMLElement>(".isp-program-card")].find((el) =>
      el.textContent?.includes("pcsp-2026.pdf"),
    );
    assert.ok(pcsp, "the PCSP draft is on the card");
    assert.equal(button(pcsp, "Discard draft"), undefined, "its discard lives on the PCSP's ISP data entry");
    assert.ok(button(card(container, "Manual draft")!, "Discard draft"), "the manual draft has the control");
    await act(async () => root.unmount());

    const hidden = await render(api, session, individual.id, false);
    assert.equal(
      button(card(hidden.container, "Manual draft")!, "Discard draft"),
      undefined,
      "without isp.configure the control is not offered",
    );
    await hidden.act(async () => hidden.root.unmount());
  });
});
