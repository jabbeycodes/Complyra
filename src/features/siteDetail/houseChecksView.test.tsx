/** Issue #98 — the house page's tiles and the Overview's house comparison, mounted with the real data hook. */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { createElement } from "react";
import type { WorkspaceView } from "../../data/localApi";
import type { ExpiringCertificate, MedSupplyStatus, SessionUser } from "../../data/types";
import { defaultPermissions } from "../../data/permissions";
import { todayIso } from "../../data/chart";
import { apiWith, click, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";
import { housesByNeed } from "../overview/HouseComparePanel";
import type { HouseCheck } from "./houseChecks";

const TODAY = todayIso();
const session = (roleKey = "administrator") =>
  ({ userId: "viewer", fullName: "Viewer", role: roleKey, roleKey, agencyId: "agency", siteId: null, permissions: defaultPermissions(roleKey) }) as unknown as SessionUser;
const site = (id: string, name: string) => ({ id, name, address: "1 Main", program: "Residential", manager: "", color: "sage", dayShiftStart: "07:00", eveningShiftStart: "15:00", overnightShiftStart: "23:00" });
const SITES = [site("site-a", "Home A"), site("site-b", "Home B")];
const member = (id: string, siteId: string) => ({ id, name: id, siteId, siteIds: [siteId], role: "DSP", roleKey: "dsp", active: true });
const workspace = () => ({
  sites: SITES, assignmentSiteIds: [], roles: [], requirements: [], plans: [], activity: [], packets: [], planStacks: [], siteReviews: [],
  individuals: [
    { id: "ind-1", name: "Individual one", site: "Home A", siteId: "site-a", color: "sage" },
    { id: "ind-2", name: "Individual two", site: "Home B", siteId: "site-b", color: "sage" },
  ],
  staff: [member("Staff A", "site-a"), member("Staff B", "site-b")],
  scorecard: { score: 0, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 },
  monthly: { equipment: [], equipmentLogs: [], drills: [], safetyReports: [] },
  monthlyDue: { safetyDay: 31, drillDay: 31, equipmentDay: 31 },
  branding: { logoUrl: null },
}) as unknown as WorkspaceView;

const supply = { totalMeds: 3, alerts: [], needsCount: [{ id: "m1", individualId: "ind-1", medicationName: "Medication", strength: "", status: "unknown", lastCountedOn: null, deliveries: [] }], criticalCount: 0, outCount: 0, checkedOn: TODAY } as unknown as MedSupplyStatus;
const stocked = { ...supply, needsCount: [], allClear: true };
const expired = { id: "c1", userId: "Staff B", staffName: "Staff B", certName: "CPR", expiresOn: "2026-01-01", daysRemaining: -5 } as unknown as ExpiringCertificate;

function calls(over: Record<string, (...args: unknown[]) => Promise<unknown>> = {}) {
  const made: string[] = [];
  const known: Record<string, (...args: unknown[]) => Promise<unknown>> = {
    getConsents: async () => ({ types: [], individuals: [], records: [] }),
    getSiteDueItems: async () => ({ items: [], medCount: 0, shiftNoteCount: 0, basedOnAssignedStaff: true, serviceDate: TODAY, doseDate: TODAY }),
    getMedicationSupplyStatus: async (id) => (id === "site-a" ? supply : stocked),
    certificatesExpiringSoon: async () => [expired],
    listStaffNeedingClearance: async () => [],
    getSiteShiftNotes: async () => [],
    getQaSiteHistory: async () => [],
    ...over,
  };
  const api = apiWith(Object.fromEntries(Object.entries(known).map(([name, read]) => [name, (...args: unknown[]) => { made.push(name); return read(...args); }])));
  return { api, made };
}
const byText = (root: ParentNode, selector: string, text: string) =>
  [...root.querySelectorAll(selector)].find((el) => el.textContent?.includes(text));

describe("house checks on screen", () => {
  let dom: JSDOM;
  before(() => { dom = installDom(); });
  after(() => dom.window.close());

  async function housePage(api: ReturnType<typeof calls>["api"], onOpenIndividual: (person: { individualId: string }) => void = () => {}) {
    const { default: SiteDetailPage } = await import("./SiteDetailPage");
    return renderWithData(createElement(SiteDetailPage, { siteId: "site-a", onBack: () => {}, onOpenIndividual }), { api, session: session(), workspace: workspace() });
  }

  it("opens what is behind a tile, and the Individual's chart from there", async () => {
    const opened: string[] = [];
    const { container, cleanup } = await housePage(calls().api, (person) => opened.push(person.individualId));
    const tile = byText(container, "button.house-check", "supply");
    assert.match(tile?.textContent ?? "", /1 to check.*Needs attention/);
    await click(tile);
    const panel = document.querySelector('[role="dialog"]');
    assert.match(panel?.textContent ?? "", /Home A.*Medication/s);
    await click(byText(panel!, "button", "Individual one"));
    assert.deepEqual(opened, ["ind-1"]);
    await cleanup();
  });

  it("a certificate at another house is not shown at this one", async () => {
    const { container, cleanup } = await housePage(calls().api);
    assert.doesNotMatch(byText(container, "button.house-check", "ertificates")?.textContent ?? "", /Overdue/);
    await cleanup();
  });

  it("a certificate saved in another tab shows here without a reload", async () => {
    const { shareSavesAs } = await import("../../data/savedElsewhere");
    let held = [] as ExpiringCertificate[];
    const { api, made } = calls({ certificatesExpiringSoon: async () => held });
    // Told through localStorage, as the demo does: jsdom's Event breaks Node's own BroadcastChannel on some versions.
    shareSavesAs("agency:viewer", true);
    try {
      const { container, cleanup } = await housePage(api);
      const tile = () => byText(container, "button.house-check", "ertificates")?.textContent ?? "";
      assert.match(tile(), /On track/);
      held = [{ ...expired, userId: "Staff A", staffName: "Staff A" }];
      const before = made.length;
      window.dispatchEvent(new dom.window.StorageEvent("storage", {
        key: "complyrer-saved", newValue: JSON.stringify({ kind: "certificates", who: "agency:viewer" }),
      }));
      for (let tries = 0; tries < 40 && !/expired/.test(tile()); tries += 1) await settle(2);
      assert.match(tile(), /1 expired.*Overdue/);
      assert.ok(made.length > before);
      await cleanup();
    } finally {
      shareSavesAs(null);
    }
  });

  it("a failed read says so and can be tried again", async () => {
    let fail = true;
    const { container, cleanup } = await housePage(calls({
      getMedicationSupplyStatus: async () => { if (fail) throw new Error("offline"); return stocked; },
    }).api);
    const tile = () => byText(container, "button.house-check", "supply");
    assert.match(tile()?.textContent ?? "", /Unavailable/);
    await click(tile());
    fail = false;
    await click(byText(document, '[role="dialog"] button', "Try again"));
    await settle();
    assert.doesNotMatch(tile()?.textContent ?? "", /Unavailable|Loading/);
    await cleanup();
  });

  it("every summary number at the top opens its list", async () => {
    const { container, cleanup } = await housePage(calls().api);
    const stats = [...container.querySelectorAll(".site-hero-stat")];
    assert.ok(stats.length >= 5);
    for (const stat of stats) {
      assert.equal(stat.tagName, "BUTTON", stat.textContent ?? "");
      await click(stat);
      assert.ok(document.querySelector('[role="dialog"] h2, [role="dialog"] h3'), stat.textContent ?? "");
      await click(document.querySelector('[role="dialog"] button[aria-label^="Close"]'));
      await settle(2);
    }
    await cleanup();
  });

  it("the comparison reads nothing until it is opened, then asks for certificates once", async () => {
    const { default: HouseComparePanel } = await import("../overview/HouseComparePanel");
    const { api, made } = calls();
    const { container, cleanup } = await renderWithData(
      createElement(HouseComparePanel, { sites: SITES, onOpenHouse: () => {}, onOpenPerson: () => {} }),
      { api, session: session(), workspace: workspace() });
    assert.deepEqual(made, []);
    await click(byText(container, "button", "Compare houses this month"));
    await settle();
    assert.equal(made.filter((name) => name === "certificatesExpiringSoon").length, 1);
    assert.equal(made.filter((name) => name === "getMedicationSupplyStatus").length, 2);
    // Home B holds the expired certificate, so it comes first.
    assert.deepEqual([...container.querySelectorAll(".house-compare-head h3")].map((el) => el.textContent), ["Home B", "Home A"]);
    await cleanup();
  });

  it("is not offered for a single house", async () => {
    const { default: HouseComparePanel } = await import("../overview/HouseComparePanel");
    const { container, cleanup } = await renderWithData(
      createElement(HouseComparePanel, { sites: [SITES[0]], onOpenHouse: () => {}, onOpenPerson: () => {} }),
      { api: calls().api, session: session(), workspace: workspace() });
    assert.equal(container.textContent, "");
    await cleanup();
  });
});

it("houses with more overdue come first, and equal ones keep their order", () => {
  const checks = (...statuses: string[]) => statuses.map((status) => ({ status }) as HouseCheck);
  const made = new Map([["a", checks("On track")], ["b", checks("Due soon", "Due soon")], ["c", checks("Overdue")], ["d", checks("On track")]]);
  assert.deepEqual(housesByNeed([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], made).map((row) => row.id), ["c", "b", "a", "d"]);
});
