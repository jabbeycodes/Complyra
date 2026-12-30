import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import { CountUnexplainedError, type ControlledCountView, type SubmitControlledCountInput } from "../../data/controlledCounts";
import { ReauthRequiredError } from "../signatures/signatureUtils";

// 2:30 PM Central, half an hour into the evening shift. The page prints the time
// of the shift change, so a live clock can put the hidden figure (18) on screen.
const NOW = Date.parse("2026-12-16T20:30:00Z");

describe("Controlled counts page", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let tl: typeof import("@testing-library/react");
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Page: typeof import("./ControlledCountsPage").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost" });
    const win = dom.window as unknown as Record<string, unknown>;
    const set = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", dom.window);
    for (const name of [
      "document", "navigator", "HTMLElement", "Element", "Node", "ShadowRoot", "DocumentFragment", "HTMLInputElement",
      "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLFieldSetElement",
      "HTMLFormElement", "HTMLLabelElement", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent",
      "FocusEvent", "NodeFilter", "getComputedStyle",
    ]) set(name, win[name]);
    set("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    set("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    dom.window.Element.prototype.getAnimations = () => [];
    set("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    tl = await import("@testing-library/react");
    ({ DataContext } = await import("../../data/DataProvider"));
    ({ default: Page } = await import("./ControlledCountsPage"));
  });
  after(() => dom.window.close());
  beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
  afterEach(() => {
    tl.cleanup();
    mock.timers.reset();
  });

  const line = {
    id: "l1", countId: "c1", medicationId: "m1", individualId: "i1", individualName: "Person One",
    medicationName: "Clonazepam", strength: "0.5 mg", expected: 18, counted: 17, isDiscrepancy: true,
    explanation: "One short", resolvedAt: null, resolvedByName: null, finding: null, countedAt: "2026-12-16T20:10:00Z",
    shiftBlock: "evening" as const, countDate: "2026-12-16", outgoingUserId: "u1", outgoingName: "Staff One",
    oncomingUserId: null, oncomingName: null,
  };
  const base: ControlledCountView = {
    siteId: "s1", siteName: "Home A", count: null, openDiscrepancies: [], missed: [], recent: [],
    slot: { countDate: "2026-12-16", shiftBlock: "evening", changeAt: "2026-12-16T20:00:00Z", endsAt: "2026-12-17T04:00:00Z", staffed: true },
    medications: [{ medicationId: "m1", individualId: "i1", individualName: "Person One", name: "Clonazepam", strength: "0.5 mg", kind: "scheduled", discontinued: false }],
  };
  const waiting: ControlledCountView = {
    ...base, openDiscrepancies: [line],
    count: { id: "c1", status: "awaiting_second", countDate: "2026-12-16", shiftBlock: "evening", changeAt: base.slot.changeAt, countedAt: line.countedAt, outgoingUserId: "u1", outgoingName: "Staff One", oncomingUserId: null, oncomingName: null, oncomingSignedAt: null, lines: [line] },
  };

  async function open(roleKey: string, userId: string, view: ControlledCountView, api: Partial<ComplyraApi> = {}) {
    const value = {
      api: { getControlledCount: async () => view, ...api },
      session: { userId, roleKey, agencyId: "a1", permissions: {} },
      workspace: { sites: [{ id: "s1", name: "Home A" }], individuals: [] },
    };
    const screen = tl.render(
      React.createElement(DataContext.Provider, { value: value as never }, React.createElement(Page)),
    );
    await screen.findByRole("heading", { name: /shift change/ });
    return screen;
  }

  it("asks for a recount or a reason when the count is off, without giving the figure", async () => {
    const sent: SubmitControlledCountInput[] = [];
    let checked = false;
    const screen = await open("dsp", "u1", base, {
      submitControlledCount: async (input) => {
        if (!checked) throw new ReauthRequiredError();
        if (!input.lines[0].explanation) throw new CountUnexplainedError("Off", ["m1"]);
        sent.push(input);
      },
      verifySigningPassword: async () => { checked = true; return { reauthAt: "" }; },
    });
    assert.doesNotMatch(screen.container.textContent!, /18/);
    const sign = () => tl.fireEvent.click(screen.getByRole("button", { name: "Sign as the outgoing staff" }));
    tl.fireEvent.change(screen.getByLabelText(/Clonazepam/), { target: { value: "17" } });
    assert.doesNotMatch(screen.container.textContent!, /match|expected/, "typing a number reveals nothing");
    sign();
    // The password sheet opens, and the same count goes through after it.
    tl.fireEvent.change(await screen.findByLabelText("Account password"), { target: { value: "pw" } });
    tl.fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));
    await screen.findByText("Does not match the records");
    assert.equal(sent.length, 0);
    assert.doesNotMatch(screen.container.textContent!, /18|expected/);
    // The same figure again still needs a reason; a recount does not.
    const button = () => screen.getByRole("button", { name: "Sign as the outgoing staff" }) as HTMLButtonElement;
    assert.equal(button().disabled, true);
    assert.ok(screen.getByText("Count Person One’s Clonazepam again, or say what you know, to sign."));
    tl.fireEvent.change(screen.getByLabelText(/Clonazepam/), { target: { value: "16" } });
    assert.equal(button().disabled, false);
    tl.fireEvent.change(screen.getByLabelText(/Clonazepam/), { target: { value: "17" } });
    tl.fireEvent.change(screen.getByLabelText(/say what you know/), { target: { value: "  " } });
    assert.equal(button().disabled, true);
    tl.fireEvent.change(screen.getByLabelText(/say what you know/), { target: { value: "One short" } });
    sign();
    await tl.waitFor(() => assert.equal(sent.length, 1));
    assert.deepEqual(sent[0].lines, [{ medicationId: "m1", counted: 17, explanation: "One short" }]);
    screen.unmount();
  });

  // T823: the button looked ready to sign with nothing counted.
  const twoMeds: ControlledCountView = {
    ...base,
    medications: [...base.medications, { ...base.medications[0], medicationId: "m2", name: "Lorazepam", strength: "1 mg" }],
  };
  const signButton = (screen: Awaited<ReturnType<typeof open>>) =>
    screen.getByRole("button", { name: "Sign as the outgoing staff" }) as HTMLButtonElement;
  const describedBy = (element: HTMLElement) => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent?.trim();

  it("cannot be signed until every medication has a count, and says what is left", async () => {
    const sent: SubmitControlledCountInput[] = [];
    const screen = await open("dsp", "u1", twoMeds, { submitControlledCount: async (input) => { sent.push(input); } });
    assert.equal(signButton(screen).disabled, true);
    assert.equal(describedBy(signButton(screen)), "Enter a count for every medication to sign. 2 left.");
    // The Enter key takes the form's own path, not the button's.
    tl.fireEvent.submit(screen.container.querySelector("form")!);
    assert.equal(sent.length, 0);

    tl.fireEvent.change(screen.getByLabelText(/Clonazepam/), { target: { value: "18" } });
    assert.equal(signButton(screen).disabled, true);
    assert.equal(describedBy(signButton(screen)), "Enter the count for Person One’s Lorazepam to sign.");

    // None left in the bottle is a count.
    tl.fireEvent.change(screen.getByLabelText(/Lorazepam/), { target: { value: "0" } });
    assert.equal(signButton(screen).disabled, false);
    assert.equal(signButton(screen).getAttribute("aria-describedby"), null);
    tl.fireEvent.click(signButton(screen));
    await tl.waitFor(() => assert.equal(sent.length, 1));
    assert.deepEqual(sent[0].lines.map((row) => row.counted), [18, 0]);

    screen.unmount();
  });

  it("cannot be signed with something that is not a count, and says so at the field", async () => {
    const sent: SubmitControlledCountInput[] = [];
    const screen = await open("dsp", "u1", base, { submitControlledCount: async (input) => { sent.push(input); } });
    const input = screen.getByLabelText(/Clonazepam/) as HTMLInputElement;
    for (const bad of ["seventeen", "-1", "17.555", "100001", " "]) {
      tl.fireEvent.change(input, { target: { value: bad } });
      assert.equal(signButton(screen).disabled, true, bad);
      tl.fireEvent.submit(screen.container.querySelector("form")!);
    }
    assert.equal(sent.length, 0);

    // No error while the figure is still being typed; one on leaving the field.
    tl.fireEvent.change(input, { target: { value: "" } });
    tl.fireEvent.blur(input);
    tl.fireEvent.change(input, { target: { value: "17." } });
    assert.equal(input.getAttribute("aria-invalid"), null);
    tl.fireEvent.blur(input);
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(describedBy(input), "Enter the count as a number, like 28 or 28.5.");
    tl.fireEvent.change(input, { target: { value: "17.5" } });
    assert.equal(input.getAttribute("aria-invalid"), null);
    assert.equal(signButton(screen).disabled, false);
    tl.fireEvent.change(input, { target: { value: "" } });
    assert.equal(signButton(screen).disabled, true, "clearing the count takes the signature away again");
    screen.unmount();
  });

  it("offers the second signature only to someone else", async () => {
    const first = await open("dsp", "u1", waiting);
    assert.equal(first.queryByRole("button", { name: /sign as the oncoming staff/ }), null);
    assert.equal(first.queryByRole("button", { name: "Close discrepancy" }), null);
    first.unmount();
    const signed: string[] = [];
    const second = await open("dsp", "u2", waiting, { signControlledCount: async (id) => { signed.push(id); } });
    tl.fireEvent.click(second.getByRole("button", { name: /sign as the oncoming staff/ }));
    await tl.waitFor(() => assert.deepEqual(signed, ["c1"]));
    second.unmount();
  });

  it("lets a nurse close a discrepancy with a finding, and an auditor only read", async () => {
    const closed: string[][] = [];
    const nurse = await open("nurse", "u3", waiting, { resolveControlledDiscrepancy: async (...args) => { closed.push(args); } });
    tl.fireEvent.change(nurse.getByLabelText("What did you find?"), { target: { value: "Destroyed" } });
    tl.fireEvent.click(nurse.getByRole("button", { name: "Close discrepancy" }));
    await tl.waitFor(() => assert.deepEqual(closed, [["l1", "Destroyed"]]));
    nurse.unmount();
    const auditor = await open("auditor", "u4", waiting);
    assert.equal(auditor.queryAllByRole("button").length, 0);
    auditor.unmount();
  });

  it("shows a refused save and keeps what was typed", async () => {
    const screen = await open("dsp", "u1", base, { submitControlledCount: async () => { throw new Error("Connection lost."); } });
    const input = screen.getByLabelText(/Clonazepam/) as HTMLInputElement;
    tl.fireEvent.change(input, { target: { value: "18" } });
    tl.fireEvent.click(screen.getByRole("button", { name: "Sign as the outgoing staff" }));
    await screen.findByRole("alert");
    assert.ok(screen.getByText("Connection lost."));
    assert.equal((screen.getByLabelText(/Clonazepam/) as HTMLInputElement).value, "18");
    screen.unmount();
  });

  it("asks for nothing at a home with no controlled medications", async () => {
    const screen = await open("dsp", "u1", { ...base, medications: [] });
    assert.ok(screen.getByText("Nothing to count"));
    assert.doesNotMatch(screen.container.textContent!, /overdue|missed|due/i);
    assert.equal(screen.queryAllByRole("button").length, 0);
    assert.equal(screen.queryAllByRole("textbox").length, 0);
    screen.unmount();
  });

  it("tells every role on the chart that a medication is counted, and only some can take it off", async () => {
    const { default: Control } = await import("./ControlledMedicationControl");
    for (const [roleKey, buttons] of [["dsp", 0], ["auditor", 0], ["house_manager", 0], ["nurse", 1]] as const) {
      const screen = tl.render(React.createElement(Control, { controlled: true, roleKey, onChange: () => {} }));
      assert.ok(screen.getByText(/count it at every shift change/), roleKey);
      assert.equal(screen.queryAllByRole("button").length, buttons, roleKey);
      screen.unmount();
    }
    const plain = tl.render(React.createElement(Control, { controlled: false, roleKey: "dsp", onChange: () => {} }));
    assert.equal(plain.container.textContent, "");
    plain.unmount();
  });
});
