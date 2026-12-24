import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";
import { emptyAdmissionDetails } from "../../data/admission";

/**
 * Sim 2026-12-21 (Dimension 7), rendered against the real components:
 *  - T612: after "Save draft changes" the Intake drafts list showed the OLD
 *    row ("No program site yet", old "Still needed") until a reload. The
 *    list now shows the saved draft in the same moment, even while its
 *    background re-read has not landed.
 *  - T565: a leftover draft for someone already on the roster says so
 *    ("Possible duplicate: already on the roster"), never "Ready to
 *    activate".
 *  - T611: preparing / sending a consent packet from the Rights & consents
 *    side panel left the row behind it at "Signature requests: None open"
 *    until the panel closed. The row now updates while the panel is open.
 * Test people are generic.
 */
describe("Dimension 7 list freshness and duplicate flags (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let IntakeWorkspace: typeof import("./IntakeWorkspace").default;
  let ConsentsWorkspace: typeof import("../consents/ConsentsWorkspace").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLFieldSetElement", "HTMLCanvasElement", "HTMLButtonElement", "HTMLInputElement",
      "HTMLTextAreaElement", "HTMLSelectElement", "HTMLAnchorElement", "HTMLDetailsElement", "HTMLFormElement",
      "Element", "Node", "Event", "MouseEvent", "KeyboardEvent", "ShadowRoot", "DocumentFragment",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../../data/DataProvider"));
    IntakeWorkspace = (await import("./IntakeWorkspace")).default;
    ConsentsWorkspace = (await import("../consents/ConsentsWorkspace")).default;
  });

  after(() => {
    dom.window.close();
  });

  async function signedIn() {
    const store = new MemoryStore(structuredClone(createEvergreenSeed()));
    const api = new LocalApi(store);
    const session = (await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_ADMIN_USERNAME,
      password: DEMO_PASSWORD,
    })) as SessionUser;
    return { api, session, store };
  }

  async function mount(api: LocalApi, session: SessionUser, element: React.ReactElement) {
    const workspace = await api.loadWorkspace(session);
    const value = {
      api, session, workspace, loading: false, loadStalled: false, error: "", usingHostedBackend: false,
      signIn: async () => {}, changePassword: async () => {}, signOut: async () => {}, deleteAccount: async () => {},
      refresh: async () => {},
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(React.createElement(DataContext.Provider, { value: value as never }, element));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    return { container, root, workspace };
  }

  async function settle(ms = 30) {
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });
  }

  async function click(el: Element | undefined | null) {
    assert.ok(el, "element to click");
    await React.act(async () => {
      el!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  function button(scope: ParentNode, text: RegExp) {
    return [...scope.querySelectorAll("button")].find((b) => text.test(b.textContent ?? ""));
  }

  async function type(input: HTMLInputElement, value: string) {
    await React.act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  }

  it("T612: the drafts list shows a saved draft at once, before its re-read lands", async () => {
    const { api, session } = await signedIn();
    const saved = await api.saveIntakeDraft({ fields: { fullName: "Draft Test Person" } });
    // After the first list read, every re-read hangs until released.
    let reads = 0;
    let release: (() => void) | null = null;
    const original = api.listIntakeDrafts.bind(api);
    api.listIntakeDrafts = async () => {
      reads += 1;
      if (reads > 1) await new Promise<void>((resolve) => (release = resolve));
      return original();
    };
    const t = await mount(api, session, React.createElement(IntakeWorkspace, { onCreated: () => {} }));
    const row = () => t.container.querySelector(".intake-draft-row")!;
    assert.match(row().textContent ?? "", /Draft Test Person/);
    await click(button(row(), /Resume/));
    const name = [...t.container.querySelectorAll(".intake-panel label.form-label")]
      .find((l) => l.firstChild?.textContent?.trim() === "Legal name")!.querySelector("input") as HTMLInputElement;
    await type(name, "Draft Test Person Renamed");
    await click(button(t.container.querySelector(".intake-panel")!, /Save draft changes/));
    assert.ok(reads >= 2, "a background re-read started");
    assert.match(row().textContent ?? "", /Draft Test Person Renamed/, "the list already shows the saved draft");
    assert.match(row().textContent ?? "", /Last saved by/);
    assert.notEqual(saved.updatedAt, (await original())[0].updatedAt);
    await React.act(async () => {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.match(row().textContent ?? "", /Draft Test Person Renamed/);
    await React.act(async () => t.root.unmount());
  });

  it("T565: a leftover draft for someone on the roster is flagged, not 'Ready to activate'", async () => {
    const { api, session, store } = await signedIn();
    const program = store.db.programs.find((p) => p.agencyId === session.agencyId)!;
    const { id: house } = await api.createSite({ name: "Test House", address: "1 Test Street", programName: program.name });
    const details = { ...emptyAdmissionDetails(), sex: "F", emergencyName: "Test Contact", emergencyPhone: "555-0100" };
    // A complete draft, then the same person admitted another way.
    const draft = await api.saveIntakeDraft({
      fields: { fullName: "Leftover Draft Person", dateOfBirth: "1984-04-04", siteId: house, ...details },
    });
    await api.createIndividual({
      fullName: "Leftover Draft Person", dateOfBirth: "1984-04-04", siteId: house, admission: details,
      duplicateConfirmation: "Admitted from the paper referral instead",
    });
    const t = await mount(api, session, React.createElement(IntakeWorkspace, { onCreated: () => {} }));
    const row = [...t.container.querySelectorAll(".intake-draft-row")].find((r) => r.textContent?.includes("Leftover Draft Person"))!;
    assert.ok(row, `draft ${draft.id} listed`);
    assert.match(row.textContent ?? "", /Possible duplicate: already on the roster/);
    assert.match(row.textContent ?? "", /If this is the same person, discard this draft/);
    assert.doesNotMatch(row.textContent ?? "", /Ready to activate/);
    assert.ok(button(row, /Discard/), "discarding stays a deliberate, confirmed step");
    await React.act(async () => t.root.unmount());
  });

  it("T665: a draft for someone similar to a person on the roster is not a plain 'Ready to activate'", async () => {
    const { api, session, store } = await signedIn();
    const program = store.db.programs.find((p) => p.agencyId === session.agencyId)!;
    const { id: house } = await api.createSite({ name: "Test House", address: "1 Test Street", programName: program.name });
    const details = { ...emptyAdmissionDetails(), sex: "F", emergencyName: "Test Contact", emergencyPhone: "555-0100" };
    await api.createIndividual({ fullName: "Similar Test Person", dateOfBirth: "1984-04-04", siteId: house, admission: details });
    await api.saveIntakeDraft({ fields: { fullName: "Similar Q Test Person", dateOfBirth: "1984-04-04", siteId: house, ...details } });
    await api.saveIntakeDraft({ fields: { fullName: "Unrelated Draft Person", dateOfBirth: "1971-01-01", siteId: house, ...details } });
    const t = await mount(api, session, React.createElement(IntakeWorkspace, { onCreated: () => {} }));
    const row = (name: string) =>
      [...t.container.querySelectorAll(".intake-draft-row")].find((r) => r.textContent?.includes(name))!.textContent ?? "";
    assert.match(row("Similar Q Test Person"), /Similar record on your roster/);
    assert.match(row("Similar Q Test Person"), /Similar Test Person · Test House/);
    assert.doesNotMatch(row("Similar Q Test Person"), /Ready to activate/);
    assert.match(row("Unrelated Draft Person"), /Ready to activate/);
    await React.act(async () => t.root.unmount());
  });

  it("T665: a confirmed duplicate keeps its warning and the recorded reason beside 'Ready to activate'", async () => {
    const { api, session, store } = await signedIn();
    const person = store.db.individuals.find((p) => p.agencyId === session.agencyId)!;
    await api.saveIntakeDraft({
      fields: { fullName: person.fullName, dateOfBirth: person.dateOfBirth },
      duplicateConfirmation: "Different parents on the referral",
    });
    const t = await mount(api, session, React.createElement(IntakeWorkspace, { onCreated: () => {} }));
    const text = t.container.querySelector(".intake-draft-row")!.textContent ?? "";
    assert.match(text, /Possible duplicate, checked as a different person by .+Different parents on the referral/);
    await React.act(async () => t.root.unmount());
  });

  it("T665: the main button is off, and says what is missing, until the form is complete", async () => {
    const { api, session } = await signedIn();
    const t = await mount(api, session, React.createElement(IntakeWorkspace, { onCreated: () => {} }));
    const submit = () => t.container.querySelector<HTMLButtonElement>('.intake-panel button[type="submit"]')!;
    assert.equal(submit().disabled, true);
    const words = document.getElementById(submit().getAttribute("aria-describedby")!)!;
    assert.match(words.textContent ?? "", /Still needed to activate: legal name, date of birth, program site.*the PCSP file, the page count\./);
    await React.act(async () => t.root.unmount());
  });

  it("T611: preparing and sending a packet in the side panel updates the row while the panel is open", async () => {
    const { api, session } = await signedIn();
    const workspace = await api.loadWorkspace(session);
    const person = workspace.individuals.find((p) => true)!;
    const t = await mount(api, session, React.createElement(ConsentsWorkspace));
    await settle();
    await click(button(t.container, /^All/));
    const cell = () =>
      [...t.container.querySelectorAll("tr.cw-row")]
        .find((r) => r.querySelector(".cw-name")?.textContent === person.name)!
        .querySelector('td[data-label="Signature requests"]')!;
    const before = cell().textContent ?? "";
    const openBefore = Number(/(\d+) open/.exec(before)?.[1] ?? 0);
    // Open the side panel and prepare a packet from it, as the sim did.
    await click([...t.container.querySelectorAll(".cw-name")].find((b) => b.textContent === person.name));
    await settle(60);
    const form = document.body.querySelector(`#cx-create-${person.id} form`) as HTMLFormElement;
    assert.ok(form, "packet form in the panel");
    const input = (label: string) =>
      [...form.querySelectorAll("label")].find((l) => l.firstChild?.textContent?.trim() === label)!.querySelector("input") as HTMLInputElement;
    const today = new Date().toISOString().slice(0, 10);
    await type(input("Expected signer"), "Test Signer");
    await type(input("Expiry/review date"), `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`);
    await React.act(async () => {
      form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    assert.ok((await api.listConsentPackets()).some((p) => p.individualId === person.id), "the packet was created");
    assert.ok(document.body.querySelector(".cx-next"), "the side panel is still open");
    assert.match(cell().textContent ?? "", new RegExp(`${openBefore + 1} open`),
      "the row behind the panel counts the new request without closing the panel");
    assert.doesNotMatch(cell().textContent ?? "", /None open/);
    await React.act(async () => t.root.unmount());
  });
});
