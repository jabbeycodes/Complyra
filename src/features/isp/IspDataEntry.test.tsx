import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { IspConfigurationSource } from "../../data/ispConfiguration";
import type { PermissionMap } from "../../data/permissions";

/**
 * T134 — the chart's ISP data entry honours the per-person isp.configure
 * grant. Before this fix the chart's ISP configuration surfaces gated on the
 * PM / administrator ROLE (canConfigureIspTasks) and the review page on
 * documents.review, so a grant holder saw nothing. The entry gates on the
 * session's effective permissions (role template + active grants overlaid
 * at sign-in), the same pattern the QA auditor grant uses.
 *
 * Three states (never granted / granted / revoked) plus the start entry.
 */

type Session = { roleKey: string; role: string; permissions?: Partial<PermissionMap> };

const DSP_NEVER_GRANTED: Session = { roleKey: "dsp", role: "dsp", permissions: { "isp.configure": false } };
const DSP_GRANTED: Session = { roleKey: "dsp", role: "dsp", permissions: { "isp.configure": true } };
// A revoke drops the grant from the overlay: the next session is the
// role template again (isp.configure false for a DSP).
const DSP_REVOKED: Session = { roleKey: "dsp", role: "dsp", permissions: { "isp.configure": false } };

function source(state: IspConfigurationSource["state"]): IspConfigurationSource {
  return {
    uploadId: "upload-1",
    fileName: "pcsp-2026.pdf",
    uploadedAt: "2026-12-01T00:00:00.000Z",
    state,
    programId: state === "none" ? null : "program-1",
    programName: state === "none" ? null : "ISP data — pcsp-2026.pdf",
    publishedProgramId: state === "published" ? "program-1" : null,
    draftProgramId: state === "draft" ? "program-1" : null,
    revisionInProgress: false,
  };
}

describe("IspDataEntry grant gating (T134)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let IspDataEntry: typeof import("./IspDataEntry").default;
  let DataContext: typeof import("../../data/DataProvider").DataContext;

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
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    IspDataEntry = (await import("./IspDataEntry")).default;
    ({ DataContext } = await import("../../data/DataProvider"));
  });

  after(() => {
    dom.window.close();
  });

  function stubApi(rows: IspConfigurationSource[] | Error) {
    const calls = { list: 0, open: [] as string[], getConfig: 0 };
    const api = {
      async listIspConfigurationSources() {
        calls.list += 1;
        if (rows instanceof Error) throw rows;
        return rows;
      },
      async openIspConfigurationDraft(uploadId: string) {
        calls.open.push(uploadId);
        return "program-draft";
      },
      async getIspConfiguration() {
        calls.getConfig += 1;
        return null;
      },
    };
    return { api, calls };
  }

  async function render(session: Session, api: ReturnType<typeof stubApi>["api"]) {
    const act = React.act;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          { value: { api: api as unknown as ComplyraApi, session } as never },
          React.createElement(IspDataEntry, {
            api: api as unknown as ComplyraApi,
            session,
            individualId: "ind-1",
          }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    return { act, container, root };
  }

  function buttons(container: HTMLElement) {
    return [...container.querySelectorAll("button")].map((b) => b.textContent?.trim());
  }

  async function click(container: HTMLElement, act: typeof React.act, text: string) {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
    assert.ok(button, `button "${text}" rendered`);
    await act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  it("never granted: a DSP sees no ISP data entry and nothing is fetched", async () => {
    const { api, calls } = stubApi([source("published")]);
    const { container, root, act } = await render(DSP_NEVER_GRANTED, api);
    assert.equal(container.querySelector("#chart-isp-data"), null);
    assert.equal(container.textContent, "");
    assert.equal(calls.list, 0);
    await act(async () => root.unmount());
  });

  it("granted: on a chart with a PUBLISHED configuration the holder sees View and Edit ISP data", async () => {
    const { api, calls } = stubApi([source("published")]);
    const { container, root, act } = await render(DSP_GRANTED, api);
    assert.ok(container.querySelector("#chart-isp-data"), "the ISP data section renders");
    assert.deepEqual(buttons(container), ["View", "Edit ISP data"]);
    assert.match(container.textContent ?? "", /Published/);

    await click(container, act, "Edit ISP data");
    // T135: opening the editor creates nothing — the revision begins at the first save.
    assert.deepEqual(calls.open, [], "Edit opens the editor without creating a draft revision");
    assert.ok(container.querySelector("#isp-config-heading"), "the configuration workspace opens on the chart");
    assert.equal(container.querySelector("#isp-config-heading")?.textContent, "Set up ISP data & assignments");
    await act(async () => root.unmount());
  });

  it("granted, start entry: on a chart with NO configuration the holder can start one", async () => {
    const { api, calls } = stubApi([source("none")]);
    const { container, root, act } = await render(DSP_GRANTED, api);
    assert.deepEqual(buttons(container), ["Set up ISP data & assignments"]);
    assert.match(container.textContent ?? "", /Not set up/);

    await click(container, act, "Set up ISP data & assignments");
    assert.deepEqual(calls.open, ["upload-1"], "starting creates the draft through the API");
    assert.ok(container.querySelector("#isp-config-heading"), "the new draft opens in the workspace");
    await act(async () => root.unmount());
  });

  it("granted: a draft opens without creating another", async () => {
    const { api, calls } = stubApi([source("draft")]);
    const { container, root, act } = await render(DSP_GRANTED, api);
    assert.deepEqual(buttons(container), ["Open draft"]);
    await click(container, act, "Open draft");
    assert.deepEqual(calls.open, []);
    assert.ok(container.querySelector("#isp-config-heading"));
    await act(async () => root.unmount());
  });

  it("revoked: after the grant is revoked the entry is gone", async () => {
    const { api, calls } = stubApi([source("published")]);
    const { container, root, act } = await render(DSP_REVOKED, api);
    assert.equal(container.querySelector("#chart-isp-data"), null);
    assert.equal(calls.list, 0);
    await act(async () => root.unmount());
  });

  it("revoked mid-session: a stale session whose list call is refused shows nothing", async () => {
    const { api } = stubApi(new Error("You do not have permission to edit ISP data."));
    const { container, root, act } = await render(DSP_GRANTED, api);
    assert.equal(container.querySelector("#chart-isp-data"), null);
    assert.equal(container.textContent, "");
    await act(async () => root.unmount());
  });
});
