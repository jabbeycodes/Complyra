/**
 * Screens that read their own records (not the shared workspace) while another
 * tab of the same person saves. The real screens, data provider and local api.
 *
 * The other tab is a second api on the same store, sending for itself through
 * the app's own code. What it sends is heard on a real BroadcastChannel and
 * handed to this tab, so a save nobody announces leaves the screen stale here
 * exactly as it does in two browser tabs.
 */
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { DataContextValue } from "../data/DataProvider";
import type { ComplyraApi } from "../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";

const PERSON = "00000000-0000-4000-8000-000000000101";
const NOW = new Date("2026-09-12T13:30:00.000Z");
const DAY = "2026-09-12";
const MONTH = "2026-09";
const STORE = "complyra-v2-meta";

/** The demo's HR seat, who keeps the staff certificates. */
const SEED = createEvergreenSeed();
const HR = SEED.profiles.find((row) => SEED.memberships.some((m) => m.userId === row.id && m.roleKey === "hr"))!.username;

type Props = Record<string, unknown>;
type Screen = (ctx: DataContextValue) => [component: string, props: Props];

const person = (ctx: DataContextValue) => ctx.workspace!.individuals.find((row) => row.id === PERSON)!;
const siteOf = (ctx: DataContextValue) => ctx.workspace!.sites.find((row) => row.id === person(ctx).siteId)!;
const nothing = () => {};

const SCREENS = {
  health: (ctx) => ["Health", { individualId: PERSON, individualName: person(ctx).name }],
  phoneHealth: (ctx) => ["PhoneHealth", {
    api: ctx.api, session: ctx.session, people: [person(ctx)], onOpenChart: nothing, onOpenMedications: nothing, onOpenSpending: nothing,
  }],
  behavior: () => ["Behavior", { individualId: PERSON }],
  consents: () => ["Consents", { individualId: PERSON }],
  consentList: () => ["ConsentList", {}],
  phoneConsents: (ctx) => ["PhoneConsents", {
    api: ctx.api, session: ctx.session, person: person(ctx), onOpenChart: nothing, onBack: nothing,
  }],
  houseCard: (ctx) => ["HouseCard", {
    api: ctx.api, session: ctx.session, siteId: siteOf(ctx).id, siteName: siteOf(ctx).name, people: [person(ctx)],
  }],
  phoneHouseCard: (ctx) => ["PhoneHouseCard", {
    api: ctx.api, session: ctx.session, siteId: siteOf(ctx).id, siteName: siteOf(ctx).name, people: [person(ctx)],
  }],
  spending: (ctx) => ["Spending", {
    api: ctx.api, session: ctx.session, individualId: PERSON, individualName: person(ctx).name, dmhId: "", dateOfBirth: "",
    siteName: siteOf(ctx).name, staffOptions: [],
  }],
  funds: () => ["Funds", { individualId: PERSON }],
  phoneSpending: (ctx) => ["PhoneSpending", {
    api: ctx.api, session: ctx.session, person: person(ctx), siteName: siteOf(ctx).name, staffOptions: [], onBack: nothing, onOpenChart: nothing,
  }],
  letters: () => ["Letters", { individualId: PERSON, renewalId: "renewal-1" }],
  certificates: () => ["Certificates", {}],
  staffCertificates: (ctx) => ["StaffCertificates", { staffName: "Staff", userId: ctx.workspace!.staff[0].id, onClose: nothing }],
  myCertificates: (ctx) => ["MyCertificates", { session: ctx.session }],
  worklist: () => ["Worklist", { individuals: [], onOpenPerson: nothing }],
} satisfies Record<string, Screen>;
type ScreenName = keyof typeof SCREENS;

describe("screens with their own reads, while another tab saves", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let React: typeof import("react");
  let ui: { [name: string]: import("react").ComponentType<never> };
  let ctx: DataContextValue;
  /** The other tab's api: same store, and it announces what the app announces. */
  let other: ComplyraApi;
  let wire: BroadcastChannel;
  /** Every message the other tab sent. */
  let sent: unknown[] = [];
  let screen: ScreenName | null = null;
  /** The demo records as first stored: every test starts from them. */
  let fresh = "";

  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
    // Built on first use from the Event of that moment; jsdom's would be refused.
    void globalThis.MessageEvent;
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://app.example.test/" });
    const win = dom.window as unknown as Record<string, unknown>;
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    for (const name of [
      "document", "navigator", "localStorage", "sessionStorage", "HTMLElement", "HTMLCanvasElement", "Element", "Node",
      "ShadowRoot", "DocumentFragment", "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement", "HTMLOptionElement",
      "HTMLDataListElement", "HTMLDetailsElement", "MutationObserver", "CustomEvent", "Event", "MouseEvent", "KeyboardEvent",
      "FocusEvent", "InputEvent", "SubmitEvent", "NodeFilter", "Text",
    ]) setGlobal(name, win[name]);
    setGlobal("window", dom.window);
    for (const name of ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
      setGlobal(name, (win[name] as () => void).bind(dom.window));
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const element = dom.window.Element.prototype as unknown as Record<string, unknown>;
    element.getAnimations = () => [];
    element.scrollIntoView = () => {};
    element.checkVisibility = () => true;
    element.showPopover = () => {};
    element.hidePopover = () => {};
    const matchMedia = (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    setGlobal("matchMedia", matchMedia);
    win.matchMedia = matchMedia;
    win.scrollTo = () => {};
    setGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });

    rtl = await import("@testing-library/react");
    React = await import("react");
    const data = await import("../data/DataProvider");
    const { LocalApi } = await import("../data/localApi");
    const { plainReads } = await import("../data/plainReads");
    const signal = await import("../data/savedElsewhere") as unknown as Record<string, <T extends object>(api: T) => T>;
    other = (signal.tellingSaves ?? signal.tellingDoseSaves)(plainReads(new LocalApi()));
    await other.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
    await other.signOut();
    fresh = localStorage.getItem(STORE)!;
    assert.ok(Boolean(fresh), "the demo records are stored");
    const spending = await import("./personalSpending/PersonalSpendingCard");
    const mine = await import("./certificates/MyCertificateUploads");
    ui = {
      DataProvider: data.DataProvider as never,
      Health: (await import("./healthTrack/HealthTrackSection")).default as never,
      PhoneHealth: (await import("./mobile/MobileHealth")).default as never,
      Behavior: (await import("./behavior/BehaviorSection")).default as never,
      Consents: (await import("./consents/Consents")).default as never,
      ConsentList: (await import("./consents/ConsentsWorkspace")).default as never,
      PhoneConsents: (await import("./mobile/MobileConsents")).default as never,
      HouseCard: (await import("./houseCard/HouseCardPanel")).default as never,
      PhoneHouseCard: (await import("./mobile/MobileHouseCard")).default as never,
      Spending: spending.PersonalSpendingSection as never,
      Funds: spending.PersonalFundsGlance as never,
      PhoneSpending: (await import("./mobile/MobilePersonalSpending")).default as never,
      Letters: (await import("./medicationOrders/PhysicianOrdersList")).default as never,
      Certificates: (await import("./certificates/CertificateManager")).default as never,
      StaffCertificates: (await import("./certificates/StaffCertificatesModal")).default as never,
      MyCertificates: ((props: { session: never }) => mine.useMyCertificates(props.session, null).panel) as never,
      Worklist: (await import("./medicationOrders/MedicationOrdersPage")).default as never,
      Ask: (await import("../components/ConfirmDialog")).ConfirmDialogHost as never,
      Probe: () => {
        ctx = data.useData();
        if (!ctx.workspace || !ctx.session || !screen) return null;
        const [component, props] = (SCREENS[screen] as Screen)(ctx);
        return React.createElement(ui[component], props as never);
      },
    };
  });

  after(() => {
    mock.timers.reset();
    dom.window.close();
  });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem(STORE, fresh);
    window.dispatchEvent(new window.StorageEvent("storage", { key: STORE, newValue: fresh }));
    await new Promise((resolve) => setTimeout(resolve));
    sent = [];
    wire = new BroadcastChannel("complyrer-saved");
    wire.onmessage = (event) => {
      sent.push(event.data);
      wire.postMessage(event.data);
    };
  });
  afterEach(() => {
    wire.close();
    rtl.cleanup();
    document.body.replaceChildren();
  });

  const settle = (ms = 120) => rtl.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  const page = () => document.body.textContent ?? "";
  const button = (name: string | RegExp) =>
    [...document.querySelectorAll("button")].find((b) =>
      typeof name === "string" ? b.textContent?.trim() === name : name.test(b.textContent ?? ""));
  const press = async (name: string | RegExp) => {
    const found = button(name);
    assert.ok(Boolean(found), `button ${name}`);
    await rtl.act(async () => { rtl.fireEvent.click(found!); });
    await settle();
  };
  /** The field whose label starts with `label`, the last one when a form below repeats it. */
  const field = (label: string) => {
    const found = [...document.querySelectorAll("label")].filter((row) => row.textContent!.trim().startsWith(label)).at(-1);
    const input = found?.querySelector<HTMLInputElement>("input, textarea, select") ??
      (found?.htmlFor ? document.getElementById(found.htmlFor) as HTMLInputElement : null);
    assert.ok(Boolean(input), `field ${label}`);
    return input!;
  };
  const type = (label: string, value: string) =>
    rtl.act(async () => { rtl.fireEvent.change(field(label), { target: { value } }); });

  async function open(next: ScreenName, username = DEMO_ADMIN_USERNAME) {
    screen = null;
    rtl.render(React.createElement(ui.DataProvider, null as never, React.createElement(ui.Probe), React.createElement(ui.Ask)));
    await settle();
    screen = next;
    await rtl.act(async () => {
      await ctx.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    });
    await settle(250);
    sent = [];
  }
  /** Save in the other tab, with time for its message and this tab's read. */
  async function elsewhere<T>(save: () => Promise<T>): Promise<T> {
    let saved!: T;
    await rtl.act(async () => { saved = await save(); });
    await settle();
    return saved;
  }

  /** A save whose own screen also reloads the workspace, which #706 already tells the other tabs. */
  const reloading = async <T,>(save: Promise<T>): Promise<T> => {
    const saved = await save;
    wire.postMessage({ kind: "workspace", who: `${ctx.session!.agencyId}:${ctx.session!.userId}` });
    return saved;
  };
  const healthNote = (note: string) => () =>
    other.addHealthTrackEntry(PERSON, { kind: "immunization", occurredOn: DAY, details: { vaccineName: "Influenza" }, note });
  const plan = (crisisSteps: string) => () =>
    other.saveBehaviorPlan(PERSON, { targetBehaviors: "Leaving the area", interventions: "Offer a break.", crisisSteps });
  const purchase = (location: string) => () =>
    other.createHouseCardEntry({
      siteId: siteOf(ctx).id, entryDate: DAY, kind: "purchase", location, amountCents: 1234, category: "groceries_household",
    });
  const spend = (location: string) => () =>
    other.createPersonalSpendingEntry({
      individualId: PERSON, entryDate: DAY, kind: "spend", location, purpose: "Haircut", amountCents: 1234,
    });
  const letter = (name: string, requestId: string | null = null) => () =>
    other.savePhysicianOrderRequest({
      requestId, individualId: PERSON,
      physician: { name, practice: "", address: "", phone: "", fax: "" },
      letter: { intro: "Please renew.", closing: "Thank you.", senderName: "Staff", senderTitle: "", senderContact: "", approvalBoxes: false },
      items: [{ category: "supply", description: "Gloves" }],
    });
  const certificate = (certName: string) => () =>
    other.addCertificate({ userId: ctx.workspace!.staff[0].id, certName, issuedOn: DAY, expiresOn: "2026-09-30" });
  const rights = (signerName: string) => () =>
    reloading(other.createRightsPacket({ individualId: PERSON, signerName }));
  const packet = (signerName: string) => () =>
    other.createConsentPacket({ individualId: PERSON, signerName, effectiveOn: DAY, reviewOn: "2027-09-12", outstandingAfterDays: 7 });
  const consent = (covers: string) => async () => {
    const register = await other.getConsents();
    return reloading(other.saveConsent({
      individualId: PERSON, typeId: register.types[0].id, covers, giver: "individual", giverName: "Signer", relationship: "Self",
      signedOn: "", effectiveOn: DAY, reviewOn: "2027-09-12", supersedesId: null,
    }));
  };
  const order = (medicationName: string) => () =>
    reloading(other.createMedicationOrder({
      individualId: PERSON, medicationName, dose: "5 mg", route: "By mouth", schedule: "Daily", scheduleTimes: ["08:00"],
      prescriberName: "Prescriber", reason: "Test", endReviewDate: "2027-01-01",
    }));

  describe("what the other tab saved shows here without a reload", () => {
    const cases: [what: string, screen: ScreenName, save: () => () => Promise<unknown>, shows: RegExp, user?: string][] = [
      ["health tracking log", "health", () => healthNote("Left arm, no reaction"), /Left arm, no reaction/],
      ["behavior plan", "behavior", () => plan("Call the house manager."), /Call the house manager\./],
      ["consents on the chart: a consent", "consents", () => consent("Outings with the home"), /Outings with the home/],
      ["consents on the chart: a rights packet", "consents", () => rights("Riley Signer"), /Riley Signer/],
      ["consents on the chart: a consent packet", "consents", () => packet("Jordan Signer"), /Jordan Signer/],
      ["consents on the phone", "phoneConsents", () => rights("Riley Signer"), /Riley Signer/],
      ["house card", "houseCard", () => purchase("Corner Grocery"), /Corner Grocery/],
      ["house card on the phone", "phoneHouseCard", () => purchase("Corner Grocery"), /Corner Grocery/],
      ["spending", "spending", () => spend("Main Street Barber"), /Main Street Barber/],
      ["spending on the phone", "phoneSpending", () => spend("Main Street Barber"), /Main Street Barber/],
      ["physician order letter", "letters", () => letter("Dr. Letterhead"), /Dr\. Letterhead/],
      ["physician orders on file", "letters", () => () =>
        other.addPhysicianOrder({ individualId: PERSON, category: "supply", description: "Nitrile gloves" }), /Nitrile gloves/],
      ["certificates by staff and expiring soon", "certificates", () => certificate("Water Safety"), /Expiring soon.*Water Safety.*Certificates by staff.*Water Safety/, HR],
      ["a staff member's certificates", "staffCertificates", () => certificate("Water Safety"), /Water Safety/, HR],
      ["order worklist", "worklist", () => order("Testamine"), /Testamine/, DEMO_NURSE_USERNAME],
    ];
    for (const [what, name, save, shows, user] of cases) {
      it(what, async () => {
        await open(name, user);
        assert.doesNotMatch(page(), shows);
        await elsewhere(save());
        assert.match(page(), shows);
      });
    }

    it("the funds balance on the chart", async () => {
      await open("funds");
      const shown = page();
      await elsewhere(spend("Main Street Barber"));
      assert.match(page(), /balance/);
      assert.notEqual(page(), shown);
    });

    it("the health log on the phone", async () => {
      await open("phoneHealth");
      await press(new RegExp(person(ctx).name));
      assert.doesNotMatch(page(), /151/);
      await elsewhere(() => other.addHealthTrackEntry(PERSON, { kind: "weight", occurredOn: DAY, details: { weightLb: "151" } }));
      assert.match(page(), /151/);
    });

    it("the funds balance on the phone's health page", async () => {
      await open("phoneHealth");
      await press(new RegExp(person(ctx).name));
      const balance = () => /Personal funds balance: \S+/.exec(page())?.[0];
      const shown = balance();
      await elsewhere(spend("Main Street Barber"));
      assert.ok(Boolean(balance()));
      assert.notEqual(balance(), shown);
    });

    it("the consent list, when a consent packet starts", async () => {
      await open("consentList");
      const reads: string[] = [];
      const proto = Object.getPrototypeOf(new (await import("../data/localApi")).LocalApi()) as Record<string, unknown>;
      const real = proto.listRightsPackets as (...args: unknown[]) => unknown;
      proto.listRightsPackets = function (this: unknown, ...args: unknown[]) { reads.push("rights"); return real.apply(this, args); };
      try {
        await elsewhere(packet("Jordan Signer"));
      } finally {
        proto.listRightsPackets = real;
      }
      assert.ok(reads.length > 0, "the list read the packets again");
    });

    it("a certificate this person sent", async () => {
      await open("myCertificates");
      await elsewhere(() => other.submitCertificate({
        file: new File(["%PDF-1.4 test"], "c.pdf", { type: "application/pdf" }), certName: "First Aid Sent", requirementId: null,
        typeLabel: "First Aid", issuedOn: "2026-09-01", expiresOn: "2027-09-01", issuer: null,
      }));
      assert.match(page(), /First Aid Sent/);
    });
  });

  describe("what is being typed here stays", () => {
    it("a new health record", async () => {
      await open("health");
      await type("Note", "Typing a note");
      await elsewhere(healthNote("Saved elsewhere"));
      assert.match(page(), /Saved elsewhere/);
      assert.equal(field("Note").value, "Typing a note");
    });

    it("a correction stays, even to a record the other tab voids, and leaving asks about it once", async () => {
      const { leavePage } = await import("../navigation/leaveGuard");
      const questions = () => document.querySelectorAll('[role="alertdialog"]').length;
      let left = 0;
      const leave = () => rtl.act(async () => { leavePage(() => { left += 1; }); });
      await open("health");
      const record = await elsewhere(healthNote("First version"));
      await rtl.act(async () => {
        rtl.fireEvent.click([...document.querySelectorAll(".health-entry")]
          .find((row) => row.textContent!.includes("First version"))!.querySelector("button")!);
      });
      assert.ok(document.querySelector('form[aria-label="Edit health record"]'), "the correction is open");
      await type("Note", "Typing a correction");
      await elsewhere(healthNote("Saved elsewhere"));
      assert.match(page(), /Saved elsewhere/);
      assert.equal(field("Note").value, "Typing a correction");

      await leave();
      assert.equal(questions(), 1);
      await elsewhere(() => other.voidHealthTrackEntry(record.id, "Wrong person"));
      assert.equal(questions(), 1, "a save elsewhere neither answers the question nor asks it again");
      assert.equal(left, 0);
      await press("Keep editing");
      assert.equal(questions(), 0);
      assert.equal(field("Note").value, "Typing a correction");

      await leave();
      await press("Discard changes");
      assert.equal(left, 1);
      assert.equal(questions(), 0);
    });

    it("a behavior plan: typed fields stay, the others follow what was saved", async () => {
      await open("behavior");
      await elsewhere(plan("First steps."));
      await press("Edit plan");
      await type("Interventions that help", "Offer music.");
      await elsewhere(plan("Second steps."));
      assert.equal(field("Interventions that help").value, "Offer music.");
      assert.equal(field("Crisis steps").value, "Second steps.");
    });

    it("a first behavior plan being written when another tab saves one", async () => {
      await open("behavior");
      await type("Crisis steps", "My own steps.");
      await elsewhere(plan("Their steps."));
      assert.equal(field("Crisis steps").value, "My own steps.");
    });

    it("two saves close together do not turn an untouched plan into a blank form", async () => {
      await open("behavior");
      const told = { kind: "behavior", who: `${ctx.session!.agencyId}:${ctx.session!.userId}` };
      await elsewhere(async () => {
        await plan("First steps.")();
        wire.postMessage(told);
        wire.postMessage(told);
      });
      assert.ok(Boolean(button("Edit plan")), "the plan, not a form nobody opened");
      assert.match(page(), /First steps\./);
      await press("Edit plan");
      await elsewhere(async () => {
        await plan("Second steps.")();
        wire.postMessage(told);
        wire.postMessage(told);
      });
      assert.equal(field("Crisis steps").value, "Second steps.");
    });

    it("an open plan nobody typed in follows, and a cancelled edit is not brought back", async () => {
      await open("behavior");
      await elsewhere(plan("First steps."));
      await press("Edit plan");
      await elsewhere(plan("Second steps."));
      assert.equal(field("Crisis steps").value, "Second steps.");
      await type("Crisis steps", "Abandoned.");
      await press("Cancel");
      await elsewhere(plan("Third steps."));
      assert.ok(Boolean(button("Edit plan")), "still the plan, not the form");
      assert.match(page(), /Third steps\./);
    });

    it("a house card entry", async () => {
      await open("houseCard");
      await type("Note", "Typing a note");
      await elsewhere(purchase("Corner Grocery"));
      assert.match(page(), /Corner Grocery/);
      assert.equal(field("Note").value, "Typing a note");
    });

    it("a spending entry", async () => {
      await open("spending");
      await type("Note", "Typing a note");
      await elsewhere(spend("Main Street Barber"));
      assert.match(page(), /Main Street Barber/);
      assert.equal(field("Note").value, "Typing a note");
    });

    it("a rights packet signer", async () => {
      await open("consents");
      await type("Expected signer", "Typing Name");
      await elsewhere(packet("Jordan Signer"));
      assert.match(page(), /Jordan Signer/);
      assert.equal(field("Expected signer").value, "Typing Name");
    });

    it("an order letter: typed text stays, an untouched letter follows", async () => {
      await open("letters");
      const saved = await elsewhere(letter("Dr. First"));
      await press("Edit letter");
      await elsewhere(letter("Dr. Second", saved.id));
      const names = () => [...document.querySelectorAll<HTMLInputElement>("input, textarea")].map((row) => row.value);
      assert.ok(names().includes("Dr. Second"), "the untouched letter follows");
      const input = [...document.querySelectorAll<HTMLInputElement>("input")].find((row) => row.value === "Dr. Second")!;
      await rtl.act(async () => { rtl.fireEvent.change(input, { target: { value: "Dr. Typed" } }); });
      await elsewhere(letter("Dr. Third", saved.id));
      assert.ok(names().includes("Dr. Typed"), "what was typed stays");
    });

    it("a certificate being added", async () => {
      await open("certificates", HR);
      await press("Add certificate");
      await type("Issue date", "2026-08-15");
      await elsewhere(certificate("Water Safety"));
      assert.match(page(), /Water Safety/);
      assert.equal(field("Issue date").value, "2026-08-15");
    });
  });

  describe("and it does no harm", () => {
    /** Replaces one api method on every LocalApi for the length of `work`. */
    async function replacing(method: string, next: (real: () => Promise<unknown>) => Promise<unknown>, work: () => Promise<void>) {
      const proto = Object.getPrototypeOf(new (await import("../data/localApi")).LocalApi()) as Record<string, unknown>;
      const real = proto[method] as (...args: unknown[]) => Promise<unknown>;
      proto[method] = function (this: unknown, ...args: unknown[]) { return next(() => real.apply(this, args)); };
      try {
        await work();
      } finally {
        proto[method] = real;
      }
    }

    for (const [name, method, save] of [
      ["houseCard", "listHouseCardEntries", () => purchase("Corner Grocery")],
      ["spending", "listPersonalSpendingEntries", () => spend("Main Street Barber")],
    ] as const) {
      it(`${name}: a read that fails leaves the ledger and the form as they were`, async () => {
        await open(name);
        await type("Note", "Typing a note");
        await replacing(method, async () => { throw new Error("offline"); }, async () => { await elsewhere<unknown>(save()); });
        assert.doesNotMatch(page(), /offline|could not be loaded/);
        assert.equal(field("Note").value, "Typing a note");
      });
    }

    /** The first read of `method` answers when told to; each read after it fails. */
    async function firstHeldThenFailing(method: string, work: (release: () => void) => Promise<void>) {
      let release = nothing;
      let reads = 0;
      await replacing(method, async (real) => {
        reads += 1;
        if (reads > 1) throw new Error("offline");
        const answer = await real();
        await new Promise<void>((resolve) => { release = resolve; });
        return answer;
      }, () => work(() => release()));
      assert.equal(reads, 2, "one read held, one failed");
    }

    for (const [name, method, kind, shown] of [
      ["behavior", "getBehaviorPlan", "behavior", /First steps\./],
      ["houseCard", "listHouseCardEntries", "houseCard", /Record an entry/],
    ] as const) {
      it(`${name}: a failed read for another tab's save does not leave the screen loading`, async () => {
        await open("behavior");
        await plan("First steps.")();
        await settle();
        rtl.cleanup();
        await firstHeldThenFailing(method, async (release) => {
          await open(name);
          assert.match(page(), /Loading/);
          wire.postMessage({ kind, who: `${ctx.session!.agencyId}:${ctx.session!.userId}` });
          await settle();
          release();
          await settle();
        });
        assert.match(page(), shown);
        assert.doesNotMatch(page(), /Loading|offline/);
      });
    }

    it("a slow read of one tracker never lands on the next one", async () => {
      await open("health");
      let release = nothing;
      let held = false;
      await replacing("listHealthTrackEntries", async (real) => {
        const rows = await real();
        if (!held) {
          held = true;
          await new Promise<void>((resolve) => { release = resolve; });
        }
        return rows;
      }, async () => {
        await elsewhere(healthNote("An immunization"));
        const tab = document.getElementById("health-track-tab-seizure")!;
        await rtl.act(async () => { rtl.fireEvent.click(tab); });
        await settle();
        release();
        await settle();
      });
      assert.ok(held, "the read was held");
      assert.doesNotMatch(page(), /An immunization/);
    });

    it("the message says what kind was saved and whose, never a record", async () => {
      await open("spending");
      await elsewhere(spend("Main Street Barber"));
      assert.deepEqual(sent, [{ kind: "spending", who: `${ctx.session!.agencyId}:${ctx.session!.userId}` }]);
    });

    it("a refused save is not announced", async () => {
      await open("spending");
      await assert.rejects(elsewhere(() => other.voidPersonalSpendingEntry("no-such-entry", "Wrong")));
      await settle();
      assert.deepEqual(sent, []);
    });

    it("after sign-out nothing is read or shown", async () => {
      await open("spending");
      const who = `${ctx.session!.agencyId}:${ctx.session!.userId}`;
      await rtl.act(async () => { await ctx.signOut(); });
      let reads = 0;
      await replacing("listPersonalSpendingEntries", (real) => { reads += 1; return real(); }, async () => {
        wire.postMessage({ kind: "spending", who });
        await settle();
      });
      assert.equal(reads, 0);
      assert.equal(ctx.session, null);
    });

    it("closing a month elsewhere shows here", async () => {
      await open("houseCard");
      await elsewhere(() => other.closeHouseCardMonth({ siteId: siteOf(ctx).id, month: MONTH, signatureText: ctx.session!.fullName }));
      assert.match(page(), /is closed and signed/);
    });
  });
});
