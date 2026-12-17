import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Medication } from "../data/chart";
import {
  DEFAULT_CONSENT_TYPES,
  type ConsentRecord,
  type ConsentRegister,
} from "../data/consents";
import { projectMedInventory } from "../data/medInventory";
import { centralTodayIso } from "../data/menuRecords";
import type { MedDoseMark, MedInventoryView, SessionUser } from "../data/types";
import type { WorkspaceIndividual } from "./mobile/types";

/**
 * D65 (founder ruling 2026-12-17, closes T487; supersedes D20's loud
 * warning on the MAR): "No consents missing banner should show on the
 * MAR page" and "that shouldn't block meds administration."
 *
 * Pinned here, rendered:
 *  - the desktop MAR card and the phone MAR show NO medication-consent
 *    banner (no alert, no "Medication consent:" text, no
 *    .med-consent-warning) for an Individual whose medication consent
 *    is missing, expired, or declined — and neither surface even reads
 *    the consent register;
 *  - a dose still records Given from the MAR in that state;
 *  - the chart's consent surface (MedConsentWarningGate, mounted at the
 *    top of the Individual chart, outside the MAR card) still shows the
 *    gap, unchanged.
 */

const TODAY = centralTodayIso();

function centralNowHhmm(): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Chicago",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

const record = (patch: Partial<ConsentRecord> = {}): ConsentRecord => ({
  id: "c-med",
  typeId: "medication",
  individualId: "ind-1",
  agencyId: "a",
  covers: "Medication administration",
  giver: "guardian",
  giverName: "Guardian",
  relationship: "Guardian",
  signedOn: "2025-01-12",
  effectiveOn: "2025-01-12",
  reviewOn: "2027-01-12",
  supersedesId: null,
  createdBy: "hm",
  createdAt: "2025-01-12T15:00:00.000Z",
  activatedBy: "hm",
  activatedAt: "2025-01-12T15:05:00.000Z",
  ...patch,
});

const registerWith = (records: ConsentRecord[]): ConsentRegister => ({
  types: DEFAULT_CONSENT_TYPES,
  records,
  revocations: [],
  individuals: [
    { id: "ind-1", agencyId: "a", siteId: "s1", fullName: "Fixture Person" },
  ],
});

const GAPS: Array<[string, ConsentRegister]> = [
  ["missing", registerWith([])],
  ["expired", registerWith([record({ reviewOn: "2020-01-01" })])],
  ["declined", registerWith([record({ outcome: "no" })])],
];

const MED: Medication = {
  id: "med-1",
  agencyId: "a",
  individualId: "ind-1",
  name: "Simulamine",
  strength: "10 mg tablet",
  kind: "scheduled",
  controlled: false,
  pillsPerDay: 1,
  remainingPills: 30,
  lastDeliveryOn: null,
  lastCountdownOn: null,
};

function viewFixture(doseTime: string): MedInventoryView {
  const view = projectMedInventory({
    med: MED,
    inventory: null,
    deliveries: [],
    prnDoses: [],
    doseExceptions: [],
    today: TODAY,
  });
  return { ...view, doseTimes: [doseTime] };
}

const PERSON = {
  id: "ind-1",
  name: "Fixture Person",
  site: "Fixture Home",
  siteId: "s1",
} as unknown as WorkspaceIndividual;

describe("D65: no medication-consent banner on the MAR (rendered)", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let DataContext: typeof import("../data/DataProvider").DataContext;
  let MarCard: typeof import("./MarCard").default;
  let MobileMar: typeof import("./mobile/MobileMar").default;
  let MedConsentWarningGate: typeof import("./consents/MedConsentWarning").default;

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
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    // The phone MAR's segmented control measures its items.
    setGlobal("HTMLButtonElement", dom.window.HTMLButtonElement);
    setGlobal("HTMLInputElement", dom.window.HTMLInputElement);
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ DataContext } = await import("../data/DataProvider"));
    MarCard = (await import("./MarCard")).default;
    MobileMar = (await import("./mobile/MobileMar")).default;
    MedConsentWarningGate = (await import("./consents/MedConsentWarning")).default;
  });

  after(() => {
    dom.window.close();
  });

  const session = {
    userId: "u-hm",
    agencyId: "a",
    roleKey: "house_manager",
    name: "Hollis Manager",
  } as unknown as SessionUser;

  function stubApi(register: ConsentRegister, view: MedInventoryView) {
    const marks: MedDoseMark[] = [];
    const calls = { getConsents: 0, markMedDose: [] as Array<{ status: string }> };
    const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
      getConsents: async () => {
        calls.getConsents += 1;
        return register;
      },
      getMedInventory: async () => [view],
      getMedDoseMarks: async (_id: unknown, day: unknown) =>
        marks.filter((m) => m.doseDate === day),
      getMedDoseMarksInRange: async () => marks,
      getStaffTrainingProfile: async () => ({ clearedForInRatio: true }),
      markMedDose: async (input: unknown) => {
        const call = input as {
          medicationId: string;
          doseDate: string;
          doseTime: string;
          status: MedDoseMark["status"];
        };
        calls.markMedDose.push(call);
        marks.push({
          id: `mark-${marks.length}`,
          agencyId: "a",
          individualId: "ind-1",
          medicationId: call.medicationId,
          doseDate: call.doseDate,
          doseTime: call.doseTime,
          status: call.status,
          markedBy: "u-hm",
          markedByName: "Hollis Manager",
          markedAt: new Date().toISOString(),
        });
      },
    };
    const api = new Proxy(known, {
      get: (target, prop: string) => target[prop] ?? (async () => []),
    }) as unknown as import("../data/localApi").ComplyraApi;
    return { api, calls };
  }

  async function mount(element: import("react").ReactElement, api: unknown) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(
          DataContext.Provider,
          {
            value: {
              api,
              session,
              workspace: null,
              loading: false,
              loadStalled: false,
              error: "",
              usingHostedBackend: false,
              signIn: async () => {},
              changePassword: async () => {},
              signOut: async () => {},
              refresh: async () => {},
            } as never,
          },
          element,
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    return { container, root };
  }

  function assertNoConsentBanner(container: HTMLElement, label: string) {
    const text = container.textContent ?? "";
    assert.equal(container.querySelector(".med-consent-warning"), null, label);
    assert.ok(!text.includes("Medication consent:"), `${label}: ${text.slice(0, 300)}`);
    assert.ok(!/consent/i.test(text), `${label}: no consent wording on the MAR`);
  }

  for (const [kind, register] of GAPS) {
    it(`desktop MAR: ${kind} medication consent shows no banner and a dose records Given`, async () => {
      const doseTime = centralNowHhmm();
      const { api, calls } = stubApi(register, viewFixture(doseTime));
      const { container, root } = await mount(
        React.createElement(MarCard, { individualId: "ind-1" }),
        api,
      );
      const text = () => container.textContent ?? "";
      assert.ok(text().includes("Medication administration — today"), text());
      assertNoConsentBanner(container, `desktop ${kind}`);
      assert.equal(calls.getConsents, 0, "the MAR never reads the consent register");

      const row = container.querySelector(".mar-row");
      assert.ok(row, text());
      const given = [...row!.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Given",
      ) as HTMLButtonElement | undefined;
      assert.ok(given, "the dose row offers Given");
      assert.equal(given!.disabled, false, "consent state never disables Given");
      await React.act(async () => {
        given!.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      assert.equal(calls.markMedDose.length, 1);
      assert.equal(calls.markMedDose[0].status, "given");
      assert.ok(text().includes("Given · Hollis Manager"), text());
      assertNoConsentBanner(container, `desktop ${kind} after mark`);

      await React.act(async () => root.unmount());
      container.remove();
    });

    it(`phone MAR: ${kind} medication consent shows no banner`, async () => {
      const { api, calls } = stubApi(register, viewFixture(centralNowHhmm()));
      const { container, root } = await mount(
        React.createElement(MobileMar, {
          api,
          session,
          people: [PERSON],
          onOpenChart: () => {},
        }),
        api,
      );
      const pick = container.querySelector(".msh-person-row") as HTMLElement | null;
      assert.ok(pick, container.textContent ?? "");
      await React.act(async () => {
        pick!.click();
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      assert.ok((container.textContent ?? "").includes("All Individuals"));
      assertNoConsentBanner(container, `phone ${kind}`);
      assert.equal(calls.getConsents, 0, "the phone MAR never reads the consent register");
      await React.act(async () => root.unmount());
      container.remove();
    });
  }

  it("the chart's consent surface still shows the medication-consent gap", async () => {
    const [, missing] = GAPS[0];
    const [, expired] = GAPS[1];
    for (const register of [missing, expired]) {
      const { api } = stubApi(register, viewFixture("08:00"));
      const { container, root } = await mount(
        React.createElement(MedConsentWarningGate, { individualId: "ind-1" }),
        api,
      );
      const banner = container.querySelector('[role="alert"]');
      assert.ok(banner, "chart consent alert present");
      assert.ok(banner!.textContent?.includes("Medication consent:"));
      await React.act(async () => root.unmount());
      container.remove();
    }
  });
});
