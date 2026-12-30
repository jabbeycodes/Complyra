import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { FallPrompt } from "../../data/fallPrompts";
import type { GerReport } from "../../data/ger";
import type { SessionUser } from "../../data/types";
import type { WorkspaceIndividual } from "./types";

/**
 * T789: the phone's Event Reports screen, opened from More. It lists the
 * picked home's reports, offers filing only with ger.create, and never says
 * "no reports" when the list could not be read.
 */
const PERSON = { id: "ind-1", name: "Fixture Person", siteId: "s1" } as unknown as WorkspaceIndividual;
const REPORT = {
  id: "r-1",
  siteId: "s1",
  individualId: "ind-1",
  eventType: "Fall",
  severity: "Low",
  eventDate: "2026-12-20",
  eventTime: "09:15",
  status: "submitted",
  notificationsMade: [],
} as unknown as GerReport;

const session = (canCreate: boolean, roleKey = "dsp") =>
  ({
    userId: "u",
    agencyId: "a",
    fullName: "Fixture Staff",
    roleKey,
    permissions: { "individuals.view": true, "ger.create": canCreate },
  }) as unknown as SessionUser;

describe("MobileEventReports", () => {
  let dom: JSDOM;
  before(() => {
    dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      HTMLFieldSetElement: dom.window.HTMLFieldSetElement,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
  });
  after(() => dom.window.close());

  async function show(listGerReports: (filter: { siteId: string }) => Promise<GerReport[]>, canCreate = true, prompts: FallPrompt[] = [], roleKey = "dsp") {
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: MobileEventReports } = await import("./MobileEventReports");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(MobileEventReports, {
          api: { listGerReports, listFallPrompts: async () => prompts } as never,
          session: session(canCreate, roleKey),
          siteId: "s1",
          siteName: "Fixture Home",
          people: [PERSON],
        }),
      );
    });
    return {
      host,
      text: () => host.textContent ?? "",
      press: (name: string) =>
        act(async () => {
          const button = [...host.querySelectorAll("button")].find((row) => row.textContent?.includes(name));
          assert.ok(button, `button ${name}`);
          button.click();
        }),
      type: (label: string, value: string) =>
        act(async () => {
          const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
          assert.ok(input, `field ${label}`);
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
          input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        }),
      close: () => act(async () => root.unmount()),
    };
  }

  it("lists the picked home's reports, with no Quick log back link", async () => {
    const asked: unknown[] = [];
    const screen = await show(async (filter) => {
      asked.push(filter);
      return [REPORT];
    });
    assert.deepEqual(asked, [{ siteId: "s1" }]);
    assert.match(screen.text(), /Event reports \(GER\) — Fixture Home/);
    assert.match(screen.text(), /Fall — Fixture Person/);
    assert.match(screen.text(), /Sun, Dec 20 · 9:15 AM ·/);
    assert.match(screen.text(), /File an incident report/);
    assert.doesNotMatch(screen.text(), /Quick log/);
    await screen.close();
  });

  it("says when older reports are left out of the short list", async () => {
    const many = Array.from({ length: 11 }, (_, n) => ({ ...REPORT, id: `r-${n}` }));
    const long = await show(async () => many);
    assert.match(long.text(), /Showing 8 of 11, most urgent first/);
    await long.close();
    const short = await show(async () => many.slice(0, 8));
    assert.doesNotMatch(short.text(), /Showing 8 of/);
    await short.close();
  });

  it("T796: search reaches the reports the short list leaves out, and says when nothing matches", async () => {
    const many = [
      ...Array.from({ length: 10 }, (_, n) => ({ ...REPORT, id: `r-${n}` })),
      { ...REPORT, id: "r-late", eventType: "Elopement/Wandering", description: "Left by the side gate." } as GerReport,
    ];
    let reads = 0;
    const screen = await show(async () => { reads += 1; return many; });
    assert.doesNotMatch(screen.host.querySelector(".msh-list")!.textContent!, /Elopement/);
    await screen.type("Search event reports", "side gate");
    assert.match(screen.host.querySelector(".msh-list")!.textContent!, /Elopement\/Wandering — Fixture Person/);
    assert.match(screen.text(), /1 of 11 reports/);
    await screen.type("Search event reports", "nothing like this");
    assert.match(screen.text(), /No event reports match/);
    assert.doesNotMatch(screen.text(), /have not filed a report/);
    await screen.press("Clear filters");
    assert.match(screen.text(), /Showing 8 of 11/);
    assert.equal(reads, 1, "searching never asks the server for more");
    await screen.close();
  });

  it("T791: asks for the report a shift note's fall still needs", async () => {
    const prompt = {
      id: "p-1", agencyId: "a", individualId: "ind-1", noteId: "n-1", noteDate: "2026-12-20",
      authorUserId: "u", authorName: "Fixture Staff", status: "open", dueAt: "2999-01-01T00:00:00Z",
      gerReportId: null, dismissedByName: "", dismissReason: "", createdAt: "2026-12-20T15:00:00Z",
    } satisfies FallPrompt;
    const screen = await show(async () => [], true, [prompt, { ...prompt, id: "p-2", individualId: "someone-else" }]);
    const links = [...screen.host.querySelectorAll(".fall-prompt a")].map((row) => row.getAttribute("href"));
    assert.deepEqual(links, ["#/event-reports/fall-p-1"], "only this home's people");
    await screen.close();
  });

  describe("an open report's link to the chart", () => {
    const linksIn = (host: HTMLElement) =>
      [...host.querySelectorAll(".msh-ger-detail a")].map((row) => [row.textContent, row.getAttribute("href")]);

    it("opens the person's chart at the ISP admission owner, for a role whose chart shows it", async () => {
      const screen = await show(async () => [REPORT], true, [], "house_manager");
      await screen.press("Fall — Fixture Person");
      assert.deepEqual(linksIn(screen.host), [["Open chart: Fixture Person", "#/plans/ind-1#chart-admission-owner"]]);
      await screen.press("Fall — Fixture Person");
      await screen.close();
    });

    it("opens the chart itself for a direct care seat, which has no such card", async () => {
      const screen = await show(async () => [REPORT]);
      await screen.press("Fall — Fixture Person");
      assert.deepEqual(linksIn(screen.host), [["Open chart: Fixture Person", "#/plans/ind-1"]]);
      await screen.press("Fall — Fixture Person");
      await screen.close();
    });

    it("is absent, and names no one, when the person is outside the viewer's access", async () => {
      const screen = await show(async () => [{ ...REPORT, individualId: "ind-elsewhere" }], true, [], "house_manager");
      await screen.press("Fall — An Individual");
      assert.match(screen.host.querySelector(".msh-ger-detail")!.textContent!, /Fall — An Individual/);
      assert.deepEqual(linksIn(screen.host), []);
      await screen.press("Fall — An Individual");
      await screen.close();
    });
  });

  it("offers no filing without ger.create", async () => {
    const screen = await show(async () => [REPORT], false);
    assert.doesNotMatch(screen.text(), /File an incident report/);
    assert.match(screen.text(), /Read-only/);
    await screen.close();
  });

  it("says loading, not empty, while the list is on its way", async () => {
    const screen = await show(() => new Promise(() => {}));
    assert.match(screen.text(), /Loading event reports/);
    assert.doesNotMatch(screen.text(), /No reports filed/);
    await screen.close();
  });

  it("a failed read is an error with Try again, never an empty list", async () => {
    let fail = true;
    const screen = await show(async () => {
      if (fail) throw new Error("offline");
      return [];
    });
    assert.ok(screen.host.querySelector('[role="alert"]'));
    assert.doesNotMatch(screen.text(), /No reports filed/);
    fail = false;
    await screen.press("Try again");
    assert.equal(screen.host.querySelector('[role="alert"]'), null);
    assert.match(screen.text(), /You have not filed a report at this home yet/);
    await screen.close();
  });

  it("an empty list says whose: a DSP's own, or the home's for someone who reads them all", async () => {
    const dsp = await show(async () => []);
    assert.match(dsp.text(), /You have not filed a report at this home yet\. Managers review the reports other staff file\./);
    assert.doesNotMatch(dsp.text(), /No reports filed at this home/);
    await dsp.close();
    const manager = await show(async () => [], true, [], "house_manager");
    assert.match(manager.text(), /No reports filed at this home yet/);
    await manager.close();
  });
});
