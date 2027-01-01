import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD, type SessionUser } from "../../data/types";
import { DEFAULT_CONSENT_TYPES, type ConsentRecord } from "../../data/consents";
import { centralTodayIso } from "../../data/menuRecords";
import type { RightsPacket } from "../../data/rightsPackets";
import { coverageRows } from "./consentsView";

/**
 * Simulator 2026-12-31: one person's row said every consent was current while
 * a signature was still needed, and the open record counted differently. The
 * row, the panel header and the record under it now read one list of what is
 * not signed yet. Test people are generic.
 */
const REQUIRED = DEFAULT_CONSENT_TYPES.filter((type) => type.required);
const TODAY = centralTodayIso();

const record = (individualId: string, typeId: string, more: Partial<ConsentRecord> = {}): ConsentRecord => ({
  id: `${individualId}-${typeId}`, agencyId: "ag", individualId, typeId, covers: "Test consent", giver: "individual",
  giverName: "Test Signer", relationship: "Self", signedOn: "2026-01-01", effectiveOn: "2026-01-01", reviewOn: "2099-01-01",
  supersedesId: null, createdBy: "u", createdAt: "2026-01-01T00:00:00Z", activatedBy: "u", activatedAt: "2026-01-01T00:00:00Z", ...more,
});
const draft = (individualId: string, typeId: string, more: Partial<ConsentRecord> = {}) =>
  record(individualId, typeId, { id: `${individualId}-${typeId}-draft`, signedOn: "", createdAt: "2026-06-01T00:00:00Z", activatedBy: null, activatedAt: null, ...more });
const rights = (individualId: string, more: Partial<RightsPacket> = {}) => ({
  id: `r-${individualId}`, individualId, status: "signed", packetOn: TODAY, signerName: "Test Signer", createdAt: "2026-01-02T00:00:00Z",
  signedAt: "2026-01-02T00:00:00Z", reviewedBy: "Test Reviewer", copyVersion: "v",
  signer: { printedName: "Test Signer", authority: "Self", authorityOther: "", signature: "x", witness: "w", accepted: true }, ...more,
}) as unknown as RightsPacket;

describe("what is not signed yet, one list", () => {
  const rowFor = (records: ConsentRecord[], more: { rightsPackets?: RightsPacket[]; consentPackets?: unknown[] } = {}) =>
    coverageRows({
      register: { types: DEFAULT_CONSENT_TYPES, records, revocations: [], individuals: [{ id: "p", agencyId: "ag", siteId: "s", fullName: "Test Person" }] },
      rightsPackets: more.rightsPackets ?? [rights("p")], consentPackets: (more.consentPackets ?? []) as never, roleKey: "administrator",
    })[0];
  const all = REQUIRED.map((type) => record("p", type.id));

  it("nothing unsigned: nothing named, no action", () => {
    const row = rowFor(all);
    assert.deepEqual(row.unsigned, []);
    assert.equal(row.needsAction, false);
  });
  it("a renewal draft is named while the signed version still counts", () => {
    const row = rowFor([...all, draft("p", "media")]);
    assert.equal(row.currentCount, REQUIRED.length);
    assert.deepEqual(row.unsigned, ["Photo/media release"]);
  });
  it("a required consent that is only a draft is unsigned, and needs action", () => {
    const row = rowFor([...all.filter((r) => r.typeId !== "media"), draft("p", "media")]);
    assert.equal(row.currentCount, REQUIRED.length - 1);
    assert.deepEqual(row.unsigned, ["Photo/media release"]);
    assert.equal(row.needsAction, true);
  });
  it("a draft older than the signed version was replaced, so it is not waiting", () => {
    assert.deepEqual(rowFor([...all, draft("p", "media", { createdAt: "2025-01-01T00:00:00Z" })]).unsigned, []);
  });
  it("an optional consent's draft is not a required signature", () => {
    assert.deepEqual(rowFor([...all, draft("p", "other")]).unsigned, []);
  });
  it("open packets are named, signed ones are not", () => {
    const open = { id: "k", individualId: "p", status: "sent", sentAt: new Date().toISOString(), outstandingAfterDays: 7 };
    const awaiting = rights("p", { id: "r2", status: "awaiting_signature", packetOn: null, signer: null, signedAt: null });
    assert.deepEqual(rowFor(all, { consentPackets: [open], rightsPackets: [rights("p"), awaiting] }).unsigned, ["Consent packet", "Rights packet"]);
    assert.deepEqual(rowFor(all, { consentPackets: [{ ...open, status: "filed" }] }).unsigned, []);
  });
});

describe("the consent row, the panel header and the record agree (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", dom.window);
    set("document", dom.window.document);
    set("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLFieldSetElement", "HTMLCanvasElement", "HTMLButtonElement", "HTMLInputElement", "HTMLTextAreaElement",
      "HTMLSelectElement", "HTMLAnchorElement", "HTMLDetailsElement", "HTMLFormElement", "Element", "Node", "Event", "MouseEvent",
      "KeyboardEvent", "ShadowRoot", "DocumentFragment",
    ]) set(name, (dom.window as unknown as Record<string, unknown>)[name]);
    set("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    set("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    set("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    set("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
  });
  after(() => dom.window.close());

  /** One person with every required consent signed, a current Rights packet, and whatever `more` leaves unsigned. */
  async function open(more: (personId: string) => ConsentRecord[], phone = false) {
    const { DataContext } = await import("../../data/DataProvider");
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = (await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD })) as SessionUser;
    const workspace = await api.loadWorkspace(session);
    const register = await api.getConsents();
    const person = register.individuals[0];
    const extra = more(person.id);
    let records = [...REQUIRED.map((type) => record(person.id, type.id)).filter((r) => !extra.some((e) => e.typeId === r.typeId && e.supersedesId === null)), ...extra];
    api.getConsents = async () => structuredClone({ ...register, individuals: [person], records, revocations: [] });
    api.listRightsPackets = async () => [rights(person.id)];
    api.listConsentPackets = async () => [];
    const Page = phone
      ? (await import("../mobile/MobileConsents")).default
      : (await import("./ConsentsWorkspace")).default;
    const props = phone ? { api, session, person: workspace.individuals.find((i) => i.id === person.id)!, onOpenChart() {}, onBack() {} } : {};
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const act = (go: () => void) => React.act(async () => { go(); await new Promise((r) => setTimeout(r, 60)); });
    await act(() => root.render(
      <DataContext.Provider value={{ api, session, workspace, refresh: async () => {} } as never}>
        {React.createElement(Page as React.ComponentType<Record<string, unknown>>, props)}
      </DataContext.Provider>,
    ));
    const text = (selector: string) => document.querySelector(selector)?.textContent ?? "";
    return {
      text, act, container,
      setRecords: (next: ConsentRecord[]) => { records = next; },
      showAll: () => act(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("All"))!.click()),
      openPanel: () => act(() => document.querySelector<HTMLButtonElement>(".cw-name")!.click()),
      close: async () => { await React.act(async () => root.unmount()); container.remove(); },
    };
  }
  const n = REQUIRED.length;

  it("an unsigned renewal: neither the row nor the panel reads as fully current, and both name it", async () => {
    const page = await open((id) => [draft(id, "media", { supersedesId: `${id}-media` })]);
    await page.showAll();
    const row = () => page.text('tr.cw-row td[data-label="Required consents"]');
    assert.doesNotMatch(row(), new RegExp(`${n} of ${n} current`));
    assert.match(row(), new RegExp(`${n} of ${n} in force`));
    assert.match(row(), /Not signed yet.*Photo\/media release/);
    await page.openPanel();
    assert.doesNotMatch(page.text(".cx-next"), /Everything is current/);
    assert.equal(page.text(".cw-panel-count"), row(), "the panel header says what the row says");
    assert.doesNotMatch(page.text(".cx-standing"), /are current/);
    assert.match(page.text(".cx-standing"), /Not signed yet: Photo\/media release/);
    await page.close();
  });

  it("a required consent that is only a draft: 8 of 9 everywhere, listed as needing action", async () => {
    const page = await open((id) => [draft(id, "media")]);
    const row = () => page.text('tr.cw-row td[data-label="Required consents"]');
    assert.match(row(), new RegExp(`${n - 1} of ${n} current`), "shown without choosing All");
    assert.match(row(), /Not signed yet.*Photo\/media release/);
    await page.openPanel();
    assert.doesNotMatch(page.text(".cx-next"), /Everything is current/);
    assert.equal(page.text(".cw-panel-count"), row());
    await page.close();
  });

  it("opening the panel re-reads the list, so an older row cannot sit above a newer record", async () => {
    const page = await open(() => []);
    await page.showAll();
    const row = () => page.text('tr.cw-row td[data-label="Required consents"]');
    assert.match(row(), new RegExp(`${n} of ${n} current`));
    // Someone else's change lands after the list was read.
    page.setRecords([]);
    await page.openPanel();
    assert.match(row(), new RegExp(`^0 of ${n} current`));
    await page.close();
  });

  it("the phone's record names it too", async () => {
    const page = await open((id) => [draft(id, "media", { supersedesId: `${id}-media` })], true);
    assert.doesNotMatch(page.container.textContent ?? "", /required consents are current/);
    assert.match(page.container.textContent ?? "", /required consents are in force\. Not signed yet: Photo\/media release\./);
    await page.close();
  });
});
