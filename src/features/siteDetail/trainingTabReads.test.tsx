/**
 * F-723-2: a house's Training & Readiness tab, mounted over the real LocalApi
 * and its real access gates. The tab reads each person's training record and
 * their certificates; a certificate read that is refused or fails must never
 * be reported as a training record that could not be read.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { createElement } from "react";
import { LocalApi, MemoryStore, type ComplyraApi } from "../../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { click, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";

const UNREAD = /could not be read|Unavailable|Training record unavailable/;
const NOT_YOURS = /Other staff's certificates are not part of your access/;
const CERTS_FAILED = /Certificates could not be loaded/;

describe("a house's Training & Readiness tab", () => {
  let dom: JSDOM;
  before(() => { dom = installDom(); });
  after(() => dom.window.close());

  async function trainingTab(roleKey: string, over: Partial<ComplyraApi> = {}) {
    const seed = structuredClone(createEvergreenSeed());
    const member = seed.memberships.find((row) => row.roleKey === roleKey);
    const username = roleKey === "administrator"
      ? DEMO_ADMIN_USERNAME
      : seed.profiles.find((row) => row.id === member?.userId)?.username;
    assert.ok(username, `a ${roleKey} sign-in exists`);
    const real = new LocalApi(new MemoryStore(seed));
    const session = await real.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    const workspace = await real.loadWorkspace(session);
    const certificateReads: string[] = [];
    const api = new Proxy(real, {
      get(target, prop) {
        if (prop in over) return over[prop as keyof ComplyraApi];
        const value = Reflect.get(target, prop) as unknown;
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (prop === "listCertificates") certificateReads.push(String(args[0]));
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as unknown as ComplyraApi;
    const { staffAtHouse } = await import("../../data/individualTransfer");
    const site = workspace.sites.find((row) =>
      (!session.siteId || row.id === session.siteId)
      && staffAtHouse(workspace.staff, row.id, workspace.houseStaffIds).length > 1);
    assert.ok(site, "a house with staff");
    const staff = staffAtHouse(workspace.staff, site.id, workspace.houseStaffIds);
    const { default: SiteDetailPage } = await import("./SiteDetailPage");
    const view = await renderWithData(
      createElement(SiteDetailPage, { siteId: site.id, onBack: () => {}, onOpenIndividual: () => {} }),
      { api, session, workspace },
    );
    const tab = [...view.container.querySelectorAll("button")].find((el) => el.textContent?.includes("Training & Readiness"));
    await click(tab);
    const panel = () => view.container.querySelector('[aria-label="Staff training and readiness"]')?.textContent ?? "";
    for (let tries = 0; tries < 40 && !panel(); tries += 1) await settle(2);
    return { ...view, panel, text: () => view.container.textContent ?? "", staff, certificateReads, real, session };
  }

  for (const roleKey of ["program_manager", "nurse"]) {
    it(`a ${roleKey} sees every training record the Training page shows them`, async () => {
      const tab = await trainingTab(roleKey);
      // The Training page's own read works for this seat...
      const roster = await tab.real.listStaffNeedingClearance();
      for (const person of tab.staff) assert.ok(roster.some((row) => row.userId === person.id), person.name);
      // ...so the house tab must not call the same records unreadable.
      assert.match(tab.panel(), /staff (is|are) ready to work in-ratio/);
      assert.doesNotMatch(tab.panel(), UNREAD);
      assert.doesNotMatch(tab.text(), /Training record unavailable/);
      await tab.cleanup();
    });

    it(`a ${roleKey} is told certificates are not in their access, and no colleague's are asked for`, async () => {
      const tab = await trainingTab(roleKey);
      assert.match(tab.text(), NOT_YOURS);
      assert.deepEqual(tab.certificateReads.filter((id) => id !== tab.session.userId), []);
      // The access rule itself is unchanged.
      const colleague = tab.staff.find((row) => row.id !== tab.session.userId)!;
      await assert.rejects(() => tab.real.listCertificates(colleague.id), /do not have permission/);
      await tab.cleanup();
    });
  }

  it("an administrator still gets certificates, with no notice", async () => {
    const tab = await trainingTab("administrator");
    assert.deepEqual([...tab.certificateReads].sort(), tab.staff.map((row) => row.id).sort());
    assert.doesNotMatch(tab.panel(), UNREAD);
    assert.doesNotMatch(tab.text(), NOT_YOURS);
    assert.doesNotMatch(tab.text(), CERTS_FAILED);
    await tab.cleanup();
  });

  it("certificates that fail to load say so, and the training record stays", async () => {
    const tab = await trainingTab("administrator", { listCertificates: async () => { throw new Error("offline"); } });
    assert.doesNotMatch(tab.panel(), UNREAD);
    assert.match(tab.text(), CERTS_FAILED);
    await tab.cleanup();
  });

  it("a training record that really fails is still counted as not read", async () => {
    const tab = await trainingTab("administrator", { getStaffTrainingProfile: async () => { throw new Error("offline"); } });
    assert.match(tab.panel(), new RegExp(`${tab.staff.length} training records could not be read`));
    assert.match(tab.panel(), /Unavailable/);
    await tab.cleanup();
  });
});
