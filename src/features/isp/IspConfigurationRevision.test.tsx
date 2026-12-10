import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi, LocalApi as LocalApiType, MemoryStore as MemoryStoreType } from "../../data/localApi";
import type { ConfigTaskInput } from "../../data/ispConfiguration";

/**
 * T135 — the chart's ISP data editor, rendered against the real local API:
 *   leg 1  opening "Edit ISP data" creates no draft revision / no Activity
 *          entry; the first save starts the revision;
 *   leg 2  the badge stays Published while the revision exists, with a
 *          secondary "Draft revision in progress" indicator;
 *   leg 4  Discard draft asks for confirmation + a reason, records it, and
 *          leaves the published version untouched.
 * (Leg 3, the staff read path, is covered in src/data/ispConfigurationRevision.test.ts.)
 */

describe("ISP data editor revisions and discard (T135)", () => {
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

  /** A Program Manager on a chart whose ISP data is PUBLISHED. */
  async function publishedChart() {
    const s = new MemoryStore(structuredClone(seed.createEvergreenSeed()));
    const local = new LocalApi(s);
    const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
    const pmRow = s.db.memberships.find(
      (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
    )!;
    const username = s.db.profiles.find((p) => p.id === pmRow.userId)!.username;
    await local.signIn({ agencyCode: seed.DEMO_AGENCY_CODE, username, password });
    const upload = await local.registerDocumentUpload({
      individualId: individual.id,
      siteId: individual.siteId,
      documentType: "pcsp",
      originalFilename: "pcsp-2026.pdf",
    });
    await local.simulatePcspExtraction(upload.id);
    const publishedId = await local.openIspConfigurationDraft(upload.id);
    await local.saveIspConfigurationTasks(publishedId, [task("Brush teeth")]);
    await local.publishIspConfiguration(publishedId);
    const session = (await local.getSession())!;
    // Spy on the call that used to create a revision on open.
    const opened: string[] = [];
    const api = new Proxy(local, {
      get(target, prop, receiver) {
        if (prop === "openIspConfigurationDraft") {
          return async (uploadId: string) => {
            opened.push(uploadId);
            return target.openIspConfigurationDraft(uploadId);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as unknown as ComplyraApi;
    const snapshot = () =>
      JSON.stringify({
        row: s.db.ispPrograms.find((p) => p.id === publishedId),
        tasks: s.db.ispProgramTasks.filter((t) => t.programId === publishedId),
      });
    return { s, api, session, individual, upload, publishedId, opened, snapshot };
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

  function badges(container: HTMLElement) {
    return [...container.querySelectorAll(".badge")].map((b) => b.textContent?.trim());
  }

  function taskTitleInput(container: HTMLElement, title: string) {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="Task title: ${title}"]`);
    assert.ok(input, `task input for "${title}"`);
    return input;
  }

  it("leg 1: opening Edit ISP data creates no draft revision and no Activity entry", async () => {
    const { s, api, session, individual, upload, opened, snapshot } = await publishedChart();
    const programsBefore = s.db.ispPrograms.length;
    const auditBefore = s.db.audit.length;
    const before = snapshot();
    const { act, container, root } = await render(api, session, individual.id);

    await click(container, act, "Edit ISP data");
    assert.ok(container.querySelector("#isp-config-heading"), "the editor opens");
    assert.equal(taskTitleInput(container, "Brush teeth").disabled, false, "the published version is editable");
    assert.match(container.textContent ?? "", /Nothing changes until you save/);
    assert.deepEqual(opened, [], "the open never calls the old draft-creating route");
    assert.equal(s.db.ispPrograms.length, programsBefore, "no draft revision was created");
    assert.equal(s.db.audit.length, auditBefore, "no Activity entry was written");
    assert.ok(!s.db.ispPrograms.some((p) => p.sourceUploadId === upload.id && p.status === "draft"));

    // Leaving without an edit still leaves nothing behind.
    await click(container, act, "Cancel editing");
    await click(container, act, "Close");
    assert.equal(s.db.ispPrograms.length, programsBefore);
    assert.equal(s.db.audit.length, auditBefore);
    assert.equal(snapshot(), before);
    assert.deepEqual(badges(container), ["Published"]);
    await act(async () => root.unmount());
  });

  it("leg 2: the first save starts the revision and the badge stays Published with a secondary indicator", async () => {
    const { s, api, session, individual, upload, snapshot } = await publishedChart();
    const before = snapshot();
    const { act, container, root } = await render(api, session, individual.id);

    await click(container, act, "Edit ISP data");
    await typeInto(act, taskTitleInput(container, "Brush teeth"), "Brush teeth twice");
    await click(container, act, "Save draft revision");

    const drafts = s.db.ispPrograms.filter((p) => p.sourceUploadId === upload.id && p.status === "draft");
    assert.equal(drafts.length, 1, "the draft revision begins at the first actual edit");
    assert.ok(s.db.audit.some((e) => e.action === "isp.configuration_revision_started" && e.targetId === drafts[0].id));
    assert.equal(snapshot(), before, "the published version is unchanged");

    // The chart list and the workspace both keep the Published badge.
    assert.ok(!badges(container).includes("Draft"), "no badge flips to Draft");
    assert.deepEqual(badges(container), ["Published", "Published"]);
    assert.match(container.textContent ?? "", /Draft revision in progress/);
    assert.ok(container.querySelector("[data-testid=isp-revision-indicator]"), "the workspace shows the revision as a secondary state");
    assert.ok(findButton(container, "Open draft revision"), "the list offers to continue the revision");
    assert.equal(findButton(container, "Edit ISP data"), undefined);
    await act(async () => root.unmount());
  });

  it("leg 4: Discard draft asks for confirmation + a reason, records it, and leaves the published version untouched", async () => {
    const { s, api, session, individual, upload, publishedId, snapshot } = await publishedChart();
    const view = (await api.getIspConfiguration(upload.id))!;
    const revisionId = await api.startIspConfigurationRevision(upload.id, {
      name: view.program.name,
      effectiveOn: view.program.effectiveOn,
      expiresOn: view.program.expiresOn,
      tasks: [task("Make the bed")],
    });
    const before = snapshot();
    const { act, container, root } = await render(api, session, individual.id);

    await click(container, act, "Open draft revision");
    await click(container, act, "Discard draft");
    const form = container.querySelector<HTMLFormElement>('form[aria-label="Discard the draft revision"]');
    assert.ok(form, "a confirmation step opens");
    assert.match(form.textContent ?? "", /Staff keep the published version/);
    assert.match(form.textContent ?? "", /recorded in the Activity log/);
    const confirm = findButton(container, "Confirm discard")!;
    assert.equal(confirm.disabled, true, "a reason is required before confirming");
    assert.ok(findButton(container, "Keep draft"));

    await typeInto(act, form.querySelector("input")!, "Opened by mistake");
    assert.equal(findButton(container, "Confirm discard")!.disabled, false);
    await act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await settle();
    });

    const discarded = s.db.ispPrograms.find((p) => p.id === revisionId)!;
    assert.equal(discarded.status, "discarded");
    assert.equal(discarded.discardReason, "Opened by mistake", "the reason is recorded");
    assert.equal(discarded.discardedBy, session.userId);
    assert.ok(discarded.discardedAt);
    const entry = s.db.audit.find((e) => e.action === "isp.configuration_discarded" && e.targetId === revisionId);
    assert.ok(entry, "the discard is in the Activity log");
    assert.match(entry.detail, /Opened by mistake/);
    assert.equal(snapshot(), before, "the published version is unchanged after the discard");

    // The draft is gone from the list; the configuration reads Published, no revision.
    assert.equal(container.querySelector("#isp-config-heading"), null, "the editor closes");
    assert.match(container.textContent ?? "", /Draft revision discarded\. Staff keep the published version\./);
    assert.doesNotMatch(container.textContent ?? "", /Draft revision in progress/);
    assert.deepEqual(badges(container), ["Published"]);
    assert.ok(findButton(container, "Edit ISP data"));
    assert.ok(s.db.ispPrograms.some((p) => p.id === publishedId && p.status === "approved"));
    await act(async () => root.unmount());
  });

  it("leg 4: Keep draft backs out without discarding anything", async () => {
    const { s, api, session, individual, upload } = await publishedChart();
    const view = (await api.getIspConfiguration(upload.id))!;
    const revisionId = await api.startIspConfigurationRevision(upload.id, {
      name: view.program.name,
      effectiveOn: view.program.effectiveOn,
      expiresOn: view.program.expiresOn,
      tasks: [task("Make the bed")],
    });
    const auditBefore = s.db.audit.length;
    const { act, container, root } = await render(api, session, individual.id);
    await click(container, act, "Open draft revision");
    await click(container, act, "Discard draft");
    await click(container, act, "Keep draft");
    assert.equal(container.querySelector("form[aria-label='Discard the draft revision']"), null);
    assert.equal(s.db.ispPrograms.find((p) => p.id === revisionId)!.status, "draft");
    assert.equal(s.db.audit.length, auditBefore);
    await act(async () => root.unmount());
  });
});
