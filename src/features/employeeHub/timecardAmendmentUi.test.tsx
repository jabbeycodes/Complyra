/**
 * T136 + the #437 remainder, rendered.
 *
 * - Approving from the reviewer's Timecards tab records what was reviewed
 *   (punch ids + hours); a punch recorded afterwards leaves the approved
 *   total as it was and the card visibly "Changed since approval", with no
 *   approve button until it is re-submitted.
 * - The decision note shows on the approved card AND in its Timecard
 *   history.
 * - The Payroll row of an approved timecard shows its hours and its note
 *   beside the approver line and the badge.
 * - The Activity log page searches the server: "timecard" finds an approval.
 *
 * Same jsdom harness as timecardDecisionUi.test.tsx, real local HR store.
 */
import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { EmployeeHubShell, PayPeriodTimecards, type HubStaffEntry } from "./EmployeeHubPage";
import { ActivityLog } from "../ActivityLog";
import { createHrStore } from "../../data/hrStore";
import { installSharedHrBucket } from "../../testSupport/sharedHrBucket";
import { todayIso } from "../../data/chart";
import type { SessionUser } from "../../data/types";
import type { Activity } from "../../domain";

const REVIEWER = "user-reviewer-t136";
const PERSON_A = "user-person-a-t136";
const PERSON_B = "user-person-b-t136";

const staffList: HubStaffEntry[] = [
  { userId: REVIEWER, fullName: "Reviewer One", email: "r@example.invalid", roleKey: "hr", siteId: null },
  { userId: PERSON_A, fullName: "Person Alpha", email: "a@example.invalid", roleKey: "dsp", siteId: "site-1" },
  { userId: PERSON_B, fullName: "Person Bravo", email: "b@example.invalid", roleKey: "dsp", siteId: "site-1" },
];

const session = {
  userId: REVIEWER,
  email: "r@example.invalid",
  username: "reviewer",
  fullName: "Reviewer One",
  jobTitle: "HR",
  role: "hr",
  roleKey: "hr",
  agencyId: "agency-t136-ui",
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

const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

/**
 * Date is pinned to a fixed mid-day Central instant for the whole file.
 * The fixtures stamp punches minutesAgo(n) into a "today" pay period; on
 * the real clock, just after Central midnight those punches landed on the
 * previous Central day — outside the period — and the cards read
 * "0.00h approved" every night ~00:00–01:30 CST. Only Date is faked, so
 * jsdom/React timers and settle() run on real time.
 */
before(() => mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T18:00:00.000Z") }));
after(() => mock.timers.reset());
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

async function mount(node: React.ReactNode) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => {
    root.render(node);
    await settle();
  });
  await React.act(async () => {
    await settle();
  });
  return {
    container,
    async unmount() {
      await React.act(async () => {
        root.unmount();
        await settle();
      });
      container.remove();
    },
  };
}

function timecardCard(container: HTMLElement): HTMLElement {
  const card = container.querySelector('[aria-label="Timecard review"]');
  assert.ok(card, "the Timecards tab renders");
  return card as HTMLElement;
}

async function click(el: Element) {
  await React.act(async () => {
    (el as HTMLElement).click();
    await settle();
  });
  await React.act(async () => {
    await settle();
  });
}

async function pickStaff(container: HTMLElement, name: string) {
  const card = timecardCard(container);
  const trigger = [...card.querySelectorAll('[data-slot="select-trigger"]')].find((el) =>
    el.closest("label")?.textContent?.includes("Staff"),
  );
  assert.ok(trigger, "staff picker renders");
  await click(trigger);
  const item = [...container.querySelectorAll('[data-slot="select-item"]')].find((el) => el.textContent === name);
  assert.ok(item, `staff option ${name}`);
  await click(item);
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

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...timecardCard(container).querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as
    | HTMLButtonElement
    | undefined;
}

describe("T136 — the reviewer's Timecards tab freezes an approval", () => {
  let shared: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    installDom();
    shared = installSharedHrBucket(session.agencyId, [REVIEWER, PERSON_A, PERSON_B]);
  });
  after(() => {
    shared.uninstall();
    removeDom();
  });

  it("approves what was reviewed; a later punch shows as changed since approval, not in the approved total", async () => {
    const today = todayIso();
    const period = await shared.as(REVIEWER).createPayPeriod(today, today);
    await shared.as(REVIEWER).addPunchForStaff({ staffId: PERSON_A, kind: "in", punchedAt: minutesAgo(40), reason: "Entry" });
    await shared.as(REVIEWER).addPunchForStaff({ staffId: PERSON_A, kind: "out", punchedAt: minutesAgo(37), reason: "Entry" });
    // T459: the owner submits before the reviewer decides.
    await shared.as(PERSON_A).submitTimecard(period.id);
    const store = shared.as(REVIEWER);

    const view = await mount(
      <EmployeeHubShell session={session} store={store} staffList={staffList} sites={[]} initialTab="timecards" />,
    );
    try {
      await pickStaff(view.container, "Person Alpha");
      const note = [...timecardCard(view.container).querySelectorAll("label")]
        .find((l) => l.textContent?.startsWith("Note for"))
        ?.querySelector("input") as HTMLInputElement;
      await typeInto(note, "Hours match");
      await click(button(view.container, "Approve timecard")!);

      const approved = await store.getTimecardApproval(period.id, PERSON_A);
      assert.equal(approved?.status, "approved");
      assert.equal(approved?.approvedMinutes, 3, "the tab sends the hours it showed");
      assert.equal(approved?.approvedPunchIds?.length, 2, "and the punches it showed");

      // #437 remainder (a): the note on the approved card and in its history.
      let text = timecardCard(view.container).textContent ?? "";
      assert.ok(text.includes("Decision note: Hours match"), "note on the approved card");
      const history = timecardCard(view.container).querySelector("details");
      assert.ok(history?.hasAttribute("open"), "the history is shown, not hidden");
      assert.match(history?.textContent ?? "", /Approved0\.05h approved · Hours match · Reviewer One/);

      // T136: another shift is recorded after approval.
      await store.addPunchForStaff({ staffId: PERSON_A, kind: "in", punchedAt: minutesAgo(30), reason: "Late entry" });
      await store.addPunchForStaff({ staffId: PERSON_A, kind: "out", punchedAt: minutesAgo(27), reason: "Late entry" });
      await pickStaff(view.container, "Person Bravo");
      await pickStaff(view.container, "Person Alpha");

      text = timecardCard(view.container).textContent ?? "";
      assert.ok(text.includes("Person Alpha · 0.05h approved"), "the header shows the approved total, unchanged");
      assert.ok(text.includes("Changed since approval"), "the card shows it changed since approval");
      assert.ok(text.includes("Hours now: 0.10h (not yet approved)"), "the new hours are shown as not approved");
      assert.ok(text.includes("Approved by Reviewer One"), "the original approval still stands, attributed");
      assert.match(text, /Changed since approval: a clock-in at .* was recorded\./, "what changed is in the history");
      assert.equal(button(view.container, "Approve timecard"), undefined, "no approval until re-submitted");
      assert.equal(button(view.container, "Re-approve with changes"), undefined);
      assert.ok(text.includes("It can be approved again once Person Alpha re-submits it."));
    } finally {
      await view.unmount();
    }
  });
});

describe("#437 remainder — the Payroll row shows hours and the note", () => {
  let shared: ReturnType<typeof installSharedHrBucket>;
  before(() => {
    installDom();
    shared = installSharedHrBucket("agency-t136-payroll", [REVIEWER, PERSON_A, PERSON_B]);
  });
  after(() => {
    shared.uninstall();
    removeDom();
  });

  it("an approved timecard's row carries its approved hours, approver line, note and badge", async () => {
    const today = todayIso();
    const period = await shared.as(REVIEWER).createPayPeriod(today, today);
    await shared.as(REVIEWER).addPunchForStaff({ staffId: PERSON_A, kind: "in", punchedAt: minutesAgo(70), reason: "Entry" });
    await shared.as(REVIEWER).addPunchForStaff({ staffId: PERSON_A, kind: "out", punchedAt: minutesAgo(40), reason: "Entry" });
    // Bravo clocked in and never out: hours recorded, but 0.00h to approve.
    await shared.as(REVIEWER).addPunchForStaff({ staffId: PERSON_B, kind: "in", punchedAt: minutesAgo(20), reason: "Entry" });
    // T459: both owners submit before anyone decides.
    await shared.as(PERSON_A).submitTimecard(period.id);
    await shared.as(PERSON_B).submitTimecard(period.id);
    await shared.as(REVIEWER).decideTimecard(period.id, PERSON_A, "approved", "Matches the schedule");
    await shared.as(REVIEWER).decideTimecard(period.id, PERSON_B, "changes_requested", "Missing a clock-out");
    const store = shared.as(REVIEWER);

    const view = await mount(<PayPeriodTimecards store={store} period={period} staffList={staffList} />);
    try {
      const details = view.container.querySelector("details") as HTMLDetailsElement;
      await React.act(async () => {
        details.open = true;
        details.dispatchEvent(new (globalThis as unknown as { Event: typeof Event }).Event("toggle"));
        await settle();
      });
      await React.act(async () => {
        await settle();
      });
      const rows = [...view.container.querySelectorAll('[data-testid="payroll-timecard-row"]')];
      assert.equal(rows.length, 2);
      const alpha = rows.find((r) => r.textContent?.includes("Person Alpha"))!.textContent ?? "";
      assert.ok(alpha.includes("0.50h approved (0.50h regular · 0.00h OT)"), `hours: ${alpha}`);
      assert.ok(alpha.includes("Approved by Reviewer One"), "approver line");
      assert.ok(alpha.includes("Note: Matches the schedule"), "the note");
      assert.ok(alpha.includes("approved"), "the badge");
      const bravo = rows.find((r) => r.textContent?.includes("Person Bravo"))!.textContent ?? "";
      assert.ok(bravo.includes("0.00h recorded"), `an undecided row shows its recorded hours: ${bravo}`);
      assert.ok(bravo.includes("Note: Missing a clock-out"));
    } finally {
      await view.unmount();
    }
  });
});

describe("#437 remainder — the Activity log finds a timecard approval", () => {
  before(installDom);
  after(removeDom);

  it("searching \"timecard\" asks the server and lists the approval", async () => {
    const latest: Activity[] = [
      { id: "1", text: "timeclock clock_in", detail: "Clocked in.", time: "2026-12-09T15:00:00Z", kind: "document" },
    ];
    const asked: string[] = [];
    const search = async (text: string): Promise<Activity[]> => {
      asked.push(text);
      return [
        {
          id: "2",
          text: "timecard approved",
          detail: "Timecard for a staff member, 2026-12-04 to 2026-12-17, 0.05 h: approved. Note: Hours match",
          time: "2026-12-08T06:17:00Z",
          kind: "review",
        },
      ];
    };
    const view = await mount(<ActivityLog activity={latest} search={search} />);
    try {
      assert.ok(view.container.textContent?.includes("timeclock clock_in"), "the latest entries show first");
      const input = view.container.querySelector('input[type="search"]') as HTMLInputElement;
      await typeInto(input, "timecard");
      await React.act(async () => {
        await settle(400);
      });
      assert.deepEqual(asked, ["timecard"]);
      const text = view.container.textContent ?? "";
      assert.ok(text.includes("timecard approved"), "the approval is listed");
      assert.ok(text.includes("Note: Hours match"));
      assert.ok(text.includes("1 matching entry"));
      assert.ok(!text.includes("timeclock clock_in"), "only matches while searching");
    } finally {
      await view.unmount();
    }
  });
});

/** One shared bucket for every user of the agency — the "database". */
class SharedBucketStorage {
  private shared: string | null = null;
  constructor(private readonly agency: string, private readonly users: string[]) {}
  getItem(): string | null {
    if (!this.shared) return null;
    const bucket = JSON.parse(this.shared);
    return JSON.stringify({ [this.agency]: Object.fromEntries(this.users.map((u) => [u, bucket])) });
  }
  setItem(_key: string, raw: string) {
    const root = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    for (const bucket of Object.values(root[this.agency] ?? {})) {
      const json = JSON.stringify(bucket);
      if (json !== this.shared) {
        this.shared = json;
        return;
      }
    }
  }
  removeItem() {
    this.shared = null;
  }
}

describe("T136 — the owner's My Timecard after a change since approval", () => {
  const agency = "agency-t136-owner";
  before(() => {
    installDom();
    Object.defineProperty(globalThis, "localStorage", {
      value: new SharedBucketStorage(agency, [REVIEWER, PERSON_A]),
      configurable: true,
      writable: true,
    });
  });
  after(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
    removeDom();
  });

  it("shows the approved hours, the changed state, and re-submits the changes", async () => {
    const reviewer = () => createHrStore({ agencyId: agency, userId: REVIEWER, roleKey: "hr" });
    const today = todayIso();
    const period = await reviewer().createPayPeriod(today, today);
    await reviewer().addPunchForStaff({ staffId: PERSON_A, kind: "in", punchedAt: minutesAgo(40), reason: "Entry" });
    await reviewer().addPunchForStaff({ staffId: PERSON_A, kind: "out", punchedAt: minutesAgo(37), reason: "Entry" });
    // T459: the owner submits before the reviewer decides.
    await createHrStore({ agencyId: agency, userId: PERSON_A, roleKey: "dsp" }).submitTimecard(period.id);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "Hours match");
    await reviewer().addPunchForStaff({ staffId: PERSON_A, kind: "in", punchedAt: minutesAgo(30), reason: "Late entry" });
    await reviewer().addPunchForStaff({ staffId: PERSON_A, kind: "out", punchedAt: minutesAgo(27), reason: "Late entry" });

    const owner = createHrStore({ agencyId: agency, userId: PERSON_A, roleKey: "dsp" });
    const ownerSession = {
      ...session,
      userId: PERSON_A,
      fullName: "Person Alpha",
      role: "dsp",
      roleKey: "dsp",
      agencyId: agency,
      permissions: { "hub.access": true },
    } as unknown as SessionUser;
    const view = await mount(
      <EmployeeHubShell session={ownerSession} store={owner} staffList={staffList} sites={[]} initialTab="timecard" />,
    );
    try {
      const card = () => view.container.querySelector('[aria-label="My timecard"]') as HTMLElement;
      let text = card().textContent ?? "";
      assert.ok(text.includes("0.05h approved"), `approved hours shown: ${text.slice(0, 200)}`);
      assert.ok(text.includes("Changed since approval"));
      assert.ok(text.includes("Reviewer's note: Hours match"), "the reviewer's note on the owner's card");
      assert.ok(text.includes("Hours now: 0.10h (not yet approved)"));
      const resubmit = [...card().querySelectorAll("button")].find((b) => b.textContent?.includes("Re-submit for approval"));
      assert.ok(resubmit, "the owner can re-submit the changes");
      await click(resubmit);
      text = card().textContent ?? "";
      assert.ok(text.includes("Re-submitted since approval"), "the badge moves to re-submitted");
      assert.ok(text.includes("Re-submitted with changes"), "and the history records it");
      const stored = await reviewer().getTimecardApproval(period.id, PERSON_A);
      assert.equal(stored?.amendmentStatus, "submitted");
      assert.equal(stored?.approvedMinutes, 3, "nothing new is approved by re-submitting");
    } finally {
      await view.unmount();
    }
  });
});

describe("T278 — My Timecard pairs punches by clock session", () => {
  const agency = "agency-t278-owner";
  before(() => {
    installDom();
    Object.defineProperty(globalThis, "localStorage", {
      value: new SharedBucketStorage(agency, [REVIEWER, PERSON_A, PERSON_B]),
      configurable: true,
      writable: true,
    });
  });
  after(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
    removeDom();
  });

  const ownerView = async (userId: string, fullName: string) => {
    const owner = createHrStore({ agencyId: agency, userId, roleKey: "dsp" });
    const ownerSession = {
      ...session,
      userId,
      fullName,
      role: "dsp",
      roleKey: "dsp",
      agencyId: agency,
      permissions: { "hub.access": true },
    } as unknown as SessionUser;
    return mount(
      <EmployeeHubShell session={ownerSession} store={owner} staffList={staffList} sites={[]} initialTab="timecard" />,
    );
  };

  it("repeat clock-ins are their own no-hours lines; a closed shift never shows Missing; totals are the true pairs", async () => {
    const reviewer = () => createHrStore({ agencyId: agency, userId: REVIEWER, roleKey: "hr" });
    const today = todayIso();
    await reviewer().createPayPeriod(today, today);
    // Three clock-ins minutes apart (pre-A2 shape), one clock-out, then a shift.
    for (const [kind, ago] of [["in", 130], ["in", 128], ["in", 121], ["out", 104], ["in", 60], ["out", 10]] as const) {
      await reviewer().addPunchForStaff({ staffId: PERSON_A, kind, punchedAt: minutesAgo(ago), reason: "Entry" });
    }
    // Person Bravo is genuinely still clocked in.
    await reviewer().addPunchForStaff({ staffId: PERSON_B, kind: "in", punchedAt: minutesAgo(30), reason: "Entry" });

    const view = await ownerView(PERSON_A, "Person Alpha");
    try {
      const card = view.container.querySelector('[aria-label="My timecard"]') as HTMLElement;
      const rows = [...card.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
      assert.equal(rows.length, 4, `rows: ${JSON.stringify(rows)}`);
      assert.ok(!rows.some((r) => r.includes("Missing")), `no Missing on a closed day: ${JSON.stringify(rows)}`);
      assert.equal(rows.filter((r) => r.includes("Extra clock-in — already clocked in since")).length, 2);
      assert.ok(rows.filter((r) => r.includes("Extra clock-in")).every((r) => r.includes("No hours counted.")));
      // 26 min + 50 min = 76 min.
      assert.ok((card.textContent ?? "").includes("1.27h total"), `total: ${(card.textContent ?? "").slice(0, 300)}`);
    } finally {
      await view.unmount();
    }

    const open = await ownerView(PERSON_B, "Person Bravo");
    try {
      const card = open.container.querySelector('[aria-label="My timecard"]') as HTMLElement;
      const rows = [...card.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
      assert.equal(rows.length, 1);
      assert.ok(rows[0].includes("Missing"), "a genuinely open clock-in still shows Missing");
    } finally {
      await open.unmount();
    }
  });
});
