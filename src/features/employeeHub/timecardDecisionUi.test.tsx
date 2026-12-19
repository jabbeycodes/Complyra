/**
 * PAYROLL-INTEGRITY (T108 / T111), rendered: the reviewer's Timecards tab.
 *
 * - The decision note field is empty with no placeholder text (the partner
 *   read the old "Thanks — approved" placeholder as a stored note on every
 *   timecard), and a draft typed for one person never shows on another
 *   person's card.
 * - An approved timecard shows who approved it, when, and the note — and
 *   offers neither "Approve timecard" nor "Request changes".
 * - T459: a timecard nobody submitted offers no decision, and says why.
 *
 * Runs the real local HR store in jsdom (same harness shape as the Team
 * Schedule site-filter test in EmployeeHubPage.test.tsx).
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { EmployeeHubShell, type HubStaffEntry } from "./EmployeeHubPage";
import { installSharedHrBucket, workedAndSubmitted } from "../../testSupport/sharedHrBucket";
import type { SessionUser } from "../../data/types";

const REVIEWER = "user-reviewer-ui";
const PERSON_A = "user-person-a-ui";
const PERSON_B = "user-person-b-ui";
const PERSON_C = "user-person-c-ui";
const PERSON_D = "user-person-d-ui";

const staffList: HubStaffEntry[] = [
  { userId: REVIEWER, fullName: "Reviewer One", email: "r@example.invalid", roleKey: "hr", siteId: null },
  { userId: PERSON_A, fullName: "Person Alpha", email: "a@example.invalid", roleKey: "dsp", siteId: "site-1" },
  { userId: PERSON_B, fullName: "Person Bravo", email: "b@example.invalid", roleKey: "dsp", siteId: "site-1" },
  { userId: PERSON_C, fullName: "Person Charlie", email: "c@example.invalid", roleKey: "dsp", siteId: "site-1" },
  { userId: PERSON_D, fullName: "Person Delta", email: "d@example.invalid", roleKey: "dsp", siteId: "site-1" },
];

const session = {
  userId: REVIEWER,
  email: "r@example.invalid",
  username: "reviewer",
  fullName: "Reviewer One",
  jobTitle: "HR",
  role: "hr",
  roleKey: "hr",
  agencyId: "agency-t108-ui",
  agencyName: "Test Agency",
  agencyCode: "TEST01",
  siteId: null,
  mustChangePassword: false,
  expiresOn: null,
  permissions: {
    "hub.access": true,
    "hub.view_team": true,
    "hub.review_timecards": true,
    "hub.approve_payroll": true,
  },
  platformAdmin: false,
  agencyStatus: "active",
} as unknown as SessionUser;

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const setNames: string[] = [];

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const setGlobal = (name: string, value: unknown) => {
    setNames.push(name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
    "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
    "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
    "HTMLOptionElement", "HTMLDataListElement", "HTMLDetailsElement", "MutationObserver",
    "CustomEvent", "Event", "MouseEvent", "KeyboardEvent", "FocusEvent", "InputEvent", "NodeFilter",
    "AbortController", "AbortSignal",
  ]) {
    setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
  }
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const win = dom.window as unknown as {
    HTMLElement: { prototype: Record<string, unknown> };
    Element: { prototype: Record<string, unknown> };
  };
  win.HTMLElement.prototype.showPopover = function () {};
  win.HTMLElement.prototype.hidePopover = function () {};
  win.Element.prototype.getAnimations = () => [];
  win.Element.prototype.scrollIntoView = function () {};
  win.Element.prototype.checkVisibility = () => true;
  win.Element.prototype.getClientRects = () => [];
  dom.window.document.elementFromPoint = () => null;
  dom.window.document.elementsFromPoint = () => [];
  if (typeof dom.window.matchMedia !== "function") {
    setGlobal("matchMedia", (query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }));
  }
  setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
}

function removeDom() {
  for (const name of setNames) delete (globalThis as Record<string, unknown>)[name];
}

function timecardCard(container: HTMLElement): HTMLElement {
  const card = container.querySelector('[aria-label="Timecard review"]');
  assert.ok(card, "the Timecards tab renders");
  return card as HTMLElement;
}

async function pickStaff(container: HTMLElement, name: string) {
  const card = timecardCard(container);
  const trigger = [...card.querySelectorAll('[data-slot="select-trigger"]')].find((el) =>
    el.closest("label")?.textContent?.includes("Staff"),
  );
  assert.ok(trigger, "staff picker renders");
  await React.act(async () => {
    (trigger as HTMLElement).click();
    await settle();
  });
  const item = [...container.querySelectorAll('[data-slot="select-item"]')].find(
    (el) => el.textContent === name,
  );
  assert.ok(item, `staff option ${name}`);
  await React.act(async () => {
    (item as HTMLElement).click();
    await settle();
  });
  await React.act(async () => {
    await settle();
  });
}

function noteInput(container: HTMLElement): HTMLInputElement | null {
  const label = [...timecardCard(container).querySelectorAll("label")].find((l) =>
    l.textContent?.startsWith("Note for"),
  );
  return (label?.querySelector("input") as HTMLInputElement | null) ?? null;
}

async function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    (globalThis as unknown as { HTMLInputElement: { prototype: object } }).HTMLInputElement.prototype,
    "value",
  )?.set;
  await React.act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event("input", { bubbles: true }));
    await settle();
  });
}

function buttonLabels(container: HTMLElement): string[] {
  return [...timecardCard(container).querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
}

describe("T108/T111 — the reviewer's Timecards tab", () => {
  let shared: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    installDom();
    shared = installSharedHrBucket(session.agencyId, [REVIEWER, PERSON_A, PERSON_B, PERSON_C, PERSON_D]);
  });
  after(() => {
    shared.uninstall();
    removeDom();
  });

  it("keeps each timecard's note its own and offers no decision on an approved card", async () => {
    const period = await shared.as(REVIEWER).createPayPeriod("2026-12-04", "2026-12-17");
    // T459: Alpha, Bravo and Charlie worked and submitted; Delta did not.
    for (const staffId of [PERSON_A, PERSON_B, PERSON_C]) {
      await workedAndSubmitted(shared.as, { reviewerId: REVIEWER, staffId, periodId: period.id, day: "2026-12-08" });
    }
    await shared.as(REVIEWER).decideTimecard(period.id, PERSON_A, "approved", "Hours match the schedule");
    const store = shared.as(REVIEWER);

    const { createRoot } = await import("react-dom/client");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await React.act(async () => {
        root.render(
          <EmployeeHubShell session={session} store={store} staffList={staffList} sites={[]} initialTab="timecards" />,
        );
        await settle();
      });
      await React.act(async () => {
        await settle();
      });

      // An undecided card: empty field, no placeholder that reads like a note.
      await pickStaff(container, "Person Bravo");
      const bInput = noteInput(container);
      assert.ok(bInput, "undecided card offers a note field");
      assert.equal(bInput.value, "");
      assert.equal(bInput.getAttribute("placeholder"), null, "no placeholder text");
      assert.ok(!timecardCard(container).textContent?.includes("Thanks — approved"));
      assert.ok(buttonLabels(container).some((l) => l.includes("Request changes")));

      // A draft typed for one person never appears on another person's card.
      await typeInto(bInput, "Draft only for Bravo");
      assert.equal(noteInput(container)?.value, "Draft only for Bravo");
      await pickStaff(container, "Person Charlie");
      assert.equal(noteInput(container)?.value, "", "Charlie's card starts empty");
      assert.ok(!timecardCard(container).textContent?.includes("Draft only for Bravo"));

      // The approved card: attributed decision, no decision buttons (T111).
      await pickStaff(container, "Person Alpha");
      const text = timecardCard(container).textContent ?? "";
      assert.ok(text.includes("Approved by Reviewer One"), "approver named");
      assert.ok(text.includes("Decision note: Hours match the schedule"), "the card's own note");
      assert.ok(text.includes("Timecard history (2)"), "history listed (submitted, approved)");
      const labels = buttonLabels(container);
      assert.ok(!labels.some((l) => l.includes("Request changes")), "no Request changes on an approved card");
      assert.ok(!labels.some((l) => l.includes("Approve timecard")), "no second approval");
      assert.equal(noteInput(container), null, "no note field on an approved card");

      // T459: a card nobody submitted has no decision to make, and says so.
      await pickStaff(container, "Person Delta");
      const deltaLabels = buttonLabels(container);
      assert.ok(!deltaLabels.some((l) => l.includes("Approve timecard")), "no Approve before submission");
      assert.ok(!deltaLabels.some((l) => l.includes("Request changes")), "no Request changes before submission");
      assert.equal(noteInput(container), null, "no decision note before submission");
      assert.ok(
        timecardCard(container).textContent?.includes("This timecard hasn't been submitted yet."),
        "the reason is said in plain words",
      );
    } finally {
      await React.act(async () => {
        root.unmount();
        await settle();
      });
      container.remove();
    }
  });
});
