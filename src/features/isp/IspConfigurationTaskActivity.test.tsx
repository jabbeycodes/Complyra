import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, LocalApi as LocalApiType, MemoryStore as MemoryStoreType } from "../../data/localApi";
import type { ConfigTaskInput } from "../../data/ispConfiguration";

/**
 * T154 / F-ISP-9 — the sim retest of #441, reproduced in the chart's ISP data
 * configuration editor (IspDataEntry → IspConfigurationWorkspace) rendered
 * against the real local API: removing one task, editing another and adding a
 * third, then "Save draft", used to write ONLY the aggregate
 * "isp.configuration_edited" entry. It now writes one entry per task (the card
 * editor's isp.program_task_removed / _edited / _added), and an Activity search
 * by each task's name finds it. A save with no task change writes none.
 */

describe("ISP data configuration editor logs each task change (T154)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let IspDataEntry: typeof import("./IspDataEntry").default;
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
      "HTMLFormElement",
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
          React.createElement(IspDataEntry, { api, session: session as never, individualId }),
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return { act, container, root };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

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

  async function typeInto(act: typeof React.act, input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      await settle();
    });
  }


  /** A Program Manager on a chart with a never-published ISP data draft (3 tasks). */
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
    await api.saveIspConfigurationTasks(draftId, [task("Brush teeth"), task("Take evening walk"), task("Fold laundry")]);
    const session = (await api.getSession())!;
    return { s, api: api as unknown as ComplyraApi, local: api, session, individual, draftId };
  }

  const PER_TASK = ["isp.program_task_removed", "isp.program_task_added", "isp.program_task_edited"];
  function perTaskSince(s: MemoryStoreType, programId: string, mark: number) {
    return s.db.audit.slice(0, s.db.audit.length - mark).filter((e) => e.targetId === programId && PER_TASK.includes(e.action));
  }

  function taskTitleInput(container: HTMLElement, title: string) {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="Task title: ${title}"]`);
    assert.ok(input, `task input for "${title}"`);
    return input;
  }

  async function clickLabelled(container: HTMLElement, act: typeof React.act, label: string) {
    const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(button, `button "${label}" rendered`);
    await act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
  }

  it("remove + edit + add in the configuration editor logs three per-task entries, each findable by task name", async () => {
    const { s, api, local, session, individual, draftId } = await draftChart();
    const { act, container, root } = await render(api, session, individual.id);
    await click(container, act, "Open draft");
    assert.ok(container.querySelector("#isp-config-heading"), "the configuration editor opens");
    const mark = s.db.audit.length;

    await clickLabelled(container, act, "Remove task Brush teeth");
    await typeInto(act, taskTitleInput(container, "Take evening walk"), "Take evening walk (20 min)");
    const addOutcome = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add task");
    assert.ok(addOutcome, "Add task rendered");
    await act(async () => {
      addOutcome.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await settle();
    });
    await typeInto(act, taskTitleInput(container, "New task"), "Water the plants");
    await click(container, act, "Save draft");

    const entries = perTaskSince(s, draftId, mark);
    assert.deepEqual(entries.map((e) => e.action).sort(), [...PER_TASK].sort(), "one removed, one edited, one added");
    assert.ok(entries.every((e) => e.actorId === session.userId));
    assert.ok(s.db.audit.slice(0, s.db.audit.length - mark).some((e) => e.action === "isp.configuration_edited"),
      "the aggregate entry is still written");
    for (const [name, verb] of [
      ["Brush teeth", "removed"],
      ["Take evening walk (20 min)", "edited"],
      ["Water the plants", "added"],
    ] as const) {
      const hits = (await local.searchActivity(session, name)).filter((a) => a.detail.includes(`${verb} the task "${name}"`));
      assert.equal(hits.length, 1, `Activity search for "${name}" finds the ${verb} entry`);
    }
    await act(async () => root.unmount());
  });

  it("a save that changes no task (name only) writes no per-task entries", async () => {
    const { s, api, session, individual, draftId } = await draftChart();
    const { act, container, root } = await render(api, session, individual.id);
    await click(container, act, "Open draft");
    const mark = s.db.audit.length;
    const name = container.querySelector<HTMLInputElement>("#isp-config-name, input[name=name]")
      ?? [...container.querySelectorAll<HTMLInputElement>("input")].find((i) => i.value.startsWith("ISP data"));
    assert.ok(name, "configuration name input");
    await typeInto(act, name, "ISP data — renamed");
    await click(container, act, "Save draft");
    assert.ok(s.db.audit.slice(0, s.db.audit.length - mark).some((e) => e.action === "isp.configuration_edited"), "the save ran");
    assert.equal(perTaskSince(s, draftId, mark).length, 0, "no task changed, no per-task entry");
    await act(async () => root.unmount());
  });
});
