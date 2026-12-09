import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, LocalApi as LocalApiType, MemoryStore as MemoryStoreType } from "../../data/localApi";
import type { ConfigTaskInput } from "../../data/ispConfiguration";

/**
 * T146 / F-ISP-1: the chart shows ONE isp_programs row on two surfaces. The
 * PCSP's ISP data configuration (IspDataEntry) and the Issue #80
 * "ISP / PCSP tasks" card (IspConfigSection, with its Approve button) both
 * read it. Discarding the configuration in the first surface left the second
 * still showing the draft, its task and Approve.
 *
 * Rendered the way IndividualChart wires them (useIspData + the
 * onConfigurationChanged reload) against the real local API.
 */

describe("Discarding ISP data clears the chart's draft program (T146)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let IspDataEntry: typeof import("./IspDataEntry").default;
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
    IspDataEntry = (await import("./IspDataEntry")).default;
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

  function task(title: string): ConfigTaskInput {
    return {
      section: "outcome",
      groupTitle: "",
      title,
      instructions: "",
      scaleKey: "yes_no_refused",
      frequency: "daily",
      measureTarget: "",
      checkSchedule: "",
      sourceItemId: null,
    };
  }

  /** A Program Manager with a never-published ISP data draft (one task). */
  async function draftChart() {
    const s = new MemoryStore(structuredClone(seed.createEvergreenSeed()));
    const api = new LocalApi(s);
    const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
    const pmRow = s.db.memberships.find(
      (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
    )!;
    const username = s.db.profiles.find((p) => p.id === pmRow.userId)!.username;
    await api.signIn({ agencyCode: seed.DEMO_AGENCY_CODE, username, password });
    const upload = await api.registerDocumentUpload({
      individualId: individual.id,
      siteId: individual.siteId,
      documentType: "pcsp",
      originalFilename: "pcsp-2026.pdf",
    });
    await api.simulatePcspExtraction(upload.id);
    const draftId = await api.openIspConfigurationDraft(upload.id);
    await api.saveIspConfigurationTasks(draftId, [task("Leftover retest task")]);
    const session = (await api.getSession())!;
    return { s, api: api as unknown as ComplyraApi, session, individual, draftId };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  /** The two chart surfaces, wired as IndividualChart wires them. */
  function ChartHarness({ api, session, individualId }: { api: ComplyraApi; session: unknown; individualId: string }) {
    const isp = useIspData(api, individualId, true);
    const runIsp = async (action: () => Promise<unknown>) => {
      try {
        await action();
        await isp.reload();
        return true;
      } catch {
        return false;
      }
    };
    return React.createElement(
      React.Fragment,
      null,
      isp.data
        ? React.createElement(IspConfigSection, {
            individualId,
            data: isp.data,
            api,
            runIsp,
            pcspSeedTitles: [],
          })
        : null,
      React.createElement(IspDataEntry, {
        api,
        session: session as never,
        individualId,
        onConfigurationChanged: () => void isp.reload(),
      }),
    );
  }

  async function render(api: ComplyraApi, session: unknown, individualId: string) {
    const act = React.act;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api, session } as never },
          React.createElement(ChartHarness, { api, session, individualId }),
        ),
      );
      await settle();
    });
    return { act, container, root };
  }

  function findButton(container: HTMLElement, text: string) {
    return [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  }

  async function click(container: HTMLElement, act: typeof React.act, text: string) {
    const button = findButton(container, text);
    assert.ok(button, `button "${text}" rendered`);
    await act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
  }

  /** The Issue #80 card for the configuration's program, if it is on screen. */
  function programCard(container: HTMLElement) {
    return [...container.querySelectorAll(".isp-program-card")].find((card) =>
      card.textContent?.includes("ISP data — pcsp-2026.pdf"),
    );
  }

  it("discarding the configuration takes the draft program, its task and Approve off the chart", async () => {
    const { s, api, session, individual, draftId } = await draftChart();
    const { act, container, root } = await render(api, session, individual.id);

    const before = programCard(container);
    assert.ok(before, "before: the draft program is on the ISP / PCSP tasks card");
    assert.match(before.textContent ?? "", /Leftover retest task/);
    assert.ok(
      [...before.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Approve"),
      "before: it offers Approve",
    );

    await click(container, act, "Open draft");
    await click(container, act, "Discard draft");
    const form = container.querySelector<HTMLFormElement>('form[aria-label="Discard the draft ISP data"]');
    assert.ok(form, "the discard confirmation opens");
    const input = form.querySelector("input")!;
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "Wrong PCSP");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await settle();
      await settle();
    });

    assert.equal(s.db.ispPrograms.find((p) => p.id === draftId)!.status, "discarded");
    assert.equal(programCard(container), undefined, "after: the draft program is gone from the card, with its Approve button");
    assert.doesNotMatch(container.textContent ?? "", /Leftover retest task/, "after: its task is no longer on the chart");
    assert.ok(
      s.db.audit.some((e) => e.action === "isp.program_discarded" && e.targetId === draftId && /Wrong PCSP/.test(e.detail)),
      "the program's discard is in the Activity log",
    );
    await act(async () => root.unmount());
  });
});
