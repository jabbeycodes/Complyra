import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { centralTodayIso } from "../../data/menuRecords";

/**
 * Fix wave 3, item 1(c) (simulation batch 7): the Personal Spending
 * month-close form PRE-CHECKED "the Individual signed the statement" —
 * a legal attestation defaulting to yes. The sign-off now starts
 * unchosen in both close forms, and submitting without a choice is
 * refused with a visible error. This test renders the real desktop
 * section against the demo workspace (Harper Soto, whose month is
 * open) signed in as her house manager.
 */

describe("PersonalSpendingCard close sign-off", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Section: typeof import("./PersonalSpendingCard").PersonalSpendingSection;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, {
        value,
        configurable: true,
        writable: true,
      });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal(
      "requestAnimationFrame",
      dom.window.requestAnimationFrame.bind(dom.window),
    );
    setGlobal(
      "cancelAnimationFrame",
      dom.window.cancelAnimationFrame.bind(dom.window),
    );
    // @ui-sdk/core references these constructors as bare globals; jsdom
    // only exposes them on its window (canonical block:
    // components/CollapsibleMigration.test.tsx). Required since slice 10:
    // the location field mounts the SDK Autocomplete.
    for (const name of [
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "HTMLFormElement",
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
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    if (typeof dom.window.matchMedia !== "function") {
      setGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      }));
    }
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    Section = (await import("./PersonalSpendingCard")).PersonalSpendingSection;
  });

  after(() => {
    dom.window.close();
  });

  it("starts with no sign-off chosen and refuses to close without one", async () => {
    const act = React.act;
    const api = new LocalApi(
      new MemoryStore(structuredClone(createEvergreenSeed())),
    );
    const session = await api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: DEMO_HM_USERNAME,
      password: DEMO_PASSWORD,
    });
    const workspace = await api.loadWorkspace(session);
    const harper = workspace.individuals.find((i) => i.name === "Harper Soto")!;
    const james = workspace.staff.find((s) => s.name === "James Wilson")!;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(Section, {
          api,
          session,
          individualId: harper.id,
          individualName: "Harper Soto",
          dmhId: "",
          dateOfBirth: "",
          siteName: "Willow House",
          staffOptions: [{ id: james.id, name: "James Wilson" }],
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    const radios = [
      ...container.querySelectorAll<HTMLInputElement>(
        'input[type="radio"][name="ps-signoff"]',
      ),
    ];
    assert.equal(radios.length, 2, "both sign-off options render");
    assert.ok(
      radios.every((radio) => !radio.checked),
      "no sign-off option is pre-checked",
    );

    const closeButton = [...container.querySelectorAll("button")].find(
      (button) => button.textContent?.startsWith("Close "),
    );
    assert.ok(closeButton, "close button rendered");
    await act(async () => {
      closeButton.dispatchEvent(
        new dom.window.MouseEvent("click", { bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.ok(
      container.textContent?.includes(
        "Record how the Individual's sign-off was handled",
      ),
      "closing without a sign-off choice is refused with a visible error",
    );
    assert.equal(
      (await api.listPersonalSpendingMonthCloses(harper.id)).length,
      0,
      "no close was recorded",
    );
    await act(async () => root.unmount());
  });

  describe("entry form on a signed month (wave 3 retest)", () => {
    const signedIn = (api: LocalApi, username: string) =>
      api.signIn({
        agencyCode: DEMO_AGENCY_CODE,
        username,
        password: DEMO_PASSWORD,
      });

    async function renderFor(username: string, closeFirst: boolean) {
      const api = new LocalApi(
        new MemoryStore(structuredClone(createEvergreenSeed())),
      );
      const admin = await signedIn(api, DEMO_ADMIN_USERNAME);
      const adminView = await api.loadWorkspace(admin);
      const ellis = adminView.individuals.find((i) => i.name === "Ellis Hart")!;
      // The DSP records their own entry while the month is still open, so
      // the Void counts below cover the own-entry path on a signed month.
      await api.signOut();
      await signedIn(api, DEMO_DSP_USERNAME);
      await api.createPersonalSpendingEntry({
        individualId: ellis.id,
        entryDate: centralTodayIso(),
        kind: "deposit",
        location: "Family",
        amountCents: 1000,
      });
      await api.signOut();
      await signedIn(api, DEMO_ADMIN_USERNAME);
      if (closeFirst) {
        await api.closePersonalSpendingMonth({
          individualId: ellis.id,
          month: centralTodayIso().slice(0, 7),
          signatureText: "Sarah Mitchell",
          individualSignoff: "individual_signed",
        });
      }
      await api.signOut();
      const session = await signedIn(api, username);
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(Section, {
            api,
            session,
            individualId: ellis.id,
            individualName: "Ellis Hart",
            dmhId: "",
            dateOfBirth: "",
            siteName: "Cedar House",
            staffOptions: [],
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      const form = container.querySelector('section[aria-label="Record an entry"]');
      const ledger = container.querySelector('section[aria-label="Ledger"]');
      const text = container.textContent ?? "";
      const voids = [...container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Void",
      ).length;
      await React.act(async () => root.unmount());
      container.remove();
      return { form, ledger, text, voids };
    }

    it("hides the form from a DSP on a closed month, and the ledger stays readable", async () => {
      const view = await renderFor(DEMO_DSP_USERNAME, true);
      assert.equal(view.form, null);
      assert.ok(view.ledger, "the ledger still renders");
      assert.match(view.text, /closed and signed/);
      assert.match(view.text, /Choose an open\s+month to record one/);
      assert.equal(view.voids, 0, "no Void, not even on their own entry");
    });

    it("keeps the form and own-entry Void for a DSP on an open month", async () => {
      const view = await renderFor(DEMO_DSP_USERNAME, false);
      assert.ok(view.form);
      assert.ok(view.voids >= 1);
    });

    for (const username of [DEMO_ADMIN_USERNAME]) {
      it(`keeps the form for ${username} on a closed month`, async () => {
        const view = await renderFor(username, true);
        assert.ok(view.form);
        assert.doesNotMatch(view.text, /Choose an open\s+month to record one/);
        assert.ok(view.voids >= 1, "a manager keeps Void on a signed month");
      });
    }
  });

  describe("Edit an entry (X8)", () => {
    const signedIn = (api: LocalApi, username: string) =>
      api.signIn({
        agencyCode: DEMO_AGENCY_CODE,
        username,
        password: DEMO_PASSWORD,
      });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

    async function setValue(input: HTMLInputElement, value: string) {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value",
      )?.set;
      await React.act(async () => {
        setter?.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        await settle();
      });
    }

    async function clickEl(el: Element) {
      await React.act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await settle();
      });
    }

    async function renderAsDsp(closeFirst: boolean) {
      const api = new LocalApi(
        new MemoryStore(structuredClone(createEvergreenSeed())),
      );
      const admin = await signedIn(api, DEMO_ADMIN_USERNAME);
      const adminView = await api.loadWorkspace(admin);
      const ellis = adminView.individuals.find((i) => i.name === "Ellis Hart")!;
      await api.signOut();
      await signedIn(api, DEMO_DSP_USERNAME);
      const own = await api.createPersonalSpendingEntry({
        individualId: ellis.id,
        entryDate: centralTodayIso(),
        kind: "deposit",
        location: "Family",
        amountCents: 1000,
      });
      await api.signOut();
      if (closeFirst) {
        await signedIn(api, DEMO_ADMIN_USERNAME);
        await api.closePersonalSpendingMonth({
          individualId: ellis.id,
          month: centralTodayIso().slice(0, 7),
          signatureText: "Admin signature",
          individualSignoff: "individual_signed",
        });
        await api.signOut();
      }
      const session = await signedIn(api, DEMO_DSP_USERNAME);
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(Section, {
            api,
            session,
            individualId: ellis.id,
            individualName: "Individual A",
            dmhId: "",
            dateOfBirth: "",
            siteName: "A home",
            staffOptions: [],
          }),
        );
        await settle();
      });
      const editButtons = () =>
        [...container.querySelectorAll("button")].filter(
          (button) => button.textContent === "Edit",
        );
      const cleanup = async () => {
        await React.act(async () => root.unmount());
        container.remove();
      };
      return { api, ellis, own, container, editButtons, cleanup };
    }

    it("a DSP edits their own entry; the original stays on the record as voided", async () => {
      const view = await renderAsDsp(false);
      const ownRow = view.container.querySelector(
        `tr[data-entry-id="${view.own.id}"]`,
      )!;
      const ownEdit = [...ownRow.querySelectorAll("button")].find(
        (button) => button.textContent === "Edit",
      );
      assert.ok(ownEdit, "Edit is offered on the DSP's own entry");
      await clickEl(ownEdit!);
      const section = view.container.querySelector(
        'section[aria-label="Edit entry"]',
      )!;
      assert.ok(section, "the edit form opens");
      const field = (label: string) =>
        [...section.querySelectorAll("label")]
          .find((l) => l.querySelector("span")?.textContent === label)
          ?.querySelector("input") as HTMLInputElement;
      assert.equal(field("Amount").value, "10.00", "pre-filled with the entry");

      // Saving with no change, or with no reason, is refused.
      const save = () =>
        [...section.querySelectorAll("button")].find(
          (b) => b.textContent === "Save changes",
        )!;
      await setValue(field("Reason for the change"), "Typo in the amount.");
      await clickEl(save());
      assert.match(view.container.textContent ?? "", /does not change the entry/);

      await setValue(field("Amount"), "12.50");
      await setValue(field("Reason for the change"), "");
      await clickEl(save());
      assert.equal(
        (await view.api.listPersonalSpendingEntries(view.ellis.id)).find(
          (e) => e.id === view.own.id,
        )?.voided,
        false,
        "nothing is changed without a reason",
      );

      await setValue(field("Reason for the change"), "Typo in the amount.");
      await clickEl(save());
      const after = await view.api.listPersonalSpendingEntries(view.ellis.id);
      const original = after.find((e) => e.id === view.own.id)!;
      assert.equal(original.voided, true, "the original is voided, never erased");
      assert.equal(original.voidReason, "Typo in the amount.");
      const replacement = after.find((e) => e.replacesEntryId === view.own.id);
      assert.ok(replacement, "a linked corrected entry replaces it");
      assert.equal(replacement!.amountCents, 1250);
      assert.equal(replacement!.location, "Family");
      assert.match(view.container.textContent ?? "", /Entry updated/);
      await view.cleanup();
    });

    it("moves to the edit form, answers inside it, and returns to the ledger", async () => {
      const view = await renderAsDsp(false);
      await clickEl(view.editButtons()[0]);
      const section = view.container.querySelector('section[aria-label="Edit entry"]')!;
      assert.ok(document.activeElement === section.querySelector("h3"), "focus moves to the form that opened");

      const button = (text: string) =>
        [...section.querySelectorAll("button")].find((b) => b.textContent === text)!;
      await clickEl(button("Save changes"));
      const alerts = [...view.container.querySelectorAll('[role="alert"]')];
      assert.equal(alerts.length, 1, "the refusal is said once");
      assert.ok(section.contains(alerts[0]), "beside the button that was pressed");
      assert.match(alerts[0].textContent ?? "", /Say why this entry is being changed/);

      await clickEl(button("Cancel"));
      assert.ok(!view.container.querySelector('section[aria-label="Edit entry"]'));
      assert.equal(document.activeElement?.textContent, "Edit", "Cancel goes back to the row's Edit");

      await clickEl(view.editButtons()[0]);
      const again = view.container.querySelector('section[aria-label="Edit entry"]')!;
      const input = (label: string) =>
        [...again.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === label)!.querySelector("input")!;
      await setValue(input("Amount"), "12.50");
      await setValue(input("Reason for the change"), "Typo in the amount.");
      await clickEl([...again.querySelectorAll("button")].find((b) => b.textContent === "Save changes")!);
      const ledger = view.container.querySelector('section[aria-label="Ledger"]')!;
      const said = ledger.querySelector('[role="status"]');
      assert.match(said?.textContent ?? "", /Entry updated/, "the outcome is said at the ledger");
      assert.ok(document.activeElement === said, "and focus lands on it");
      await view.cleanup();
    });

    it("a DSP gets no Edit on a signed month, their own entry included", async () => {
      const view = await renderAsDsp(true);
      assert.equal(view.editButtons().length, 0);
      await view.cleanup();
    });
  });
});
