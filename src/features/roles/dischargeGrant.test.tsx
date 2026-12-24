/**
 * T534 / T528 — the discharge and move permissions are grantable to ONE
 * person through Manage access (not only role-wide), and the grant reaches
 * that person's session. Renders the real grants control against the local
 * store. Test people are generic.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import React from "react";
import PipelineGrantsControl from "./PipelineGrantsControl";
import { DataContext } from "../../data/DataProvider";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { DISCHARGE_GRANT_KEYS, TRANSFER_GRANT_KEYS } from "../../data/ispConfiguration";
import { canDischargeIndividual, canTransferIndividual, ROLE_TEMPLATES } from "../../data/permissions";
import { canReadDischarged } from "../../data/access";

const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));
const setNames: string[] = [];
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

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
    "HTMLElement", "Element", "Node", "HTMLInputElement", "HTMLButtonElement", "Event", "MouseEvent",
    "FocusEvent", "InputEvent", "MutationObserver",
  ]) {
    setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
  }
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

describe("T534 / T528 — per-person discharge and move grants", () => {
  before(installDom);
  after(removeDom);

  it("Manage access renders a Discharging people and a Moving people section", () => {
    const app = readFileSync(new URL("../../App.tsx", import.meta.url), "utf8");
    assert.match(app, /<h3>Discharging people<\/h3>/);
    assert.match(app, /keys=\{DISCHARGE_GRANT_KEYS\}/);
    assert.match(app, /<h3>Moving people between houses<\/h3>/);
    assert.match(app, /keys=\{TRANSFER_GRANT_KEYS\}/);
  });

  for (const [label, keys, can] of [
    ["discharge", DISCHARGE_GRANT_KEYS, canDischargeIndividual],
    ["move", TRANSFER_GRANT_KEYS, canTransferIndividual],
  ] as const) {
    it(`granting ${label} to one house manager reaches their session, and revoking takes it away`, async () => {
      const store = new MemoryStore(structuredClone(createEvergreenSeed()));
      const adminApi = new LocalApi(store);
      // The local store keeps one signed-in session: each house manager
      // check signs in fresh, then the administrator signs back in.
      const hmSession = async () => {
        const session = await new LocalApi(store).signIn(login(DEMO_HM_USERNAME));
        await adminApi.signIn(login(DEMO_ADMIN_USERNAME));
        return session;
      };
      const hmBefore = await hmSession();
      const admin = (await adminApi.getSession())!;
      assert.equal(can(hmBefore), false, "a house manager does not hold it by role");
      const key = keys[0];
      const notes: string[] = [];
      const workspace = await adminApi.loadWorkspace(admin);

      const view = await mount(
        <DataContext.Provider value={{ api: adminApi, session: admin, workspace } as never}>
          <PipelineGrantsControl
            userId={hmBefore.userId}
            name="Test House Manager"
            roleKey="house_manager"
            onChanged={(m) => notes.push(m)}
            keys={keys}
            showHistory={false}
          />
        </DataContext.Provider>,
      );
      try {
        const box = () =>
          view.container.querySelector(`input[aria-describedby="grant-help-${key}"]`) as HTMLInputElement;
        assert.ok(box(), "the grant is offered");
        assert.equal(box().disabled, false, "and can be switched for this one person");
        assert.equal(box().checked, false);

        await React.act(async () => {
          box().click();
          await settle(100);
        });
        assert.equal(notes.length, 1, "the grant saved");
        assert.equal(box().checked, true);
        const granted = await hmSession();
        assert.equal(can(granted), true, "the grantee's next session holds it");
        if (label === "discharge") assert.equal(canReadDischarged(granted), true, "and can read the archive");

        await React.act(async () => {
          box().click();
          await settle(100);
        });
        assert.equal(box().checked, false);
        const revoked = await hmSession();
        assert.equal(can(revoked), false, "revoking takes it away again");
      } finally {
        await view.unmount();
      }
    });
  }

  it("'Included with this role' follows the agency's own role settings, so a role switched off can still grant one person", async () => {
    const store = new MemoryStore(structuredClone(createEvergreenSeed()));
    const adminApi = new LocalApi(store);
    const admin = await adminApi.signIn(login(DEMO_ADMIN_USERNAME));
    const workspace = await adminApi.loadWorkspace(admin);
    const pm = store.db.memberships.find((m) => m.agencyId === admin.agencyId && m.roleKey === "program_manager");
    assert.ok(pm, "the demo agency has a program manager");
    assert.equal(ROLE_TEMPLATES.find((t) => t.key === "program_manager")!.permissions["individuals.discharge"], true,
      "the template gives program managers the key");
    // The agency switched it off for the whole role in Roles & Access.
    const roles = workspace.roles.map((role) =>
      role.key === "program_manager"
        ? { ...role, permissions: { ...role.permissions, "individuals.discharge": false } }
        : role,
    );

    const view = await mount(
      <DataContext.Provider value={{ api: adminApi, session: admin, workspace: { ...workspace, roles } } as never}>
        <PipelineGrantsControl
          userId={pm.userId}
          name="Test Program Manager"
          roleKey="program_manager"
          onChanged={() => {}}
          keys={DISCHARGE_GRANT_KEYS}
          showHistory={false}
        />
      </DataContext.Provider>,
    );
    try {
      const box = view.container.querySelector(
        'input[aria-describedby="grant-help-individuals.discharge"]',
      ) as HTMLInputElement;
      assert.equal(box.checked, false, "not shown as included");
      assert.equal(box.disabled, false, "the per-person grant is open");
      assert.ok(!(view.container.textContent ?? "").includes("Included with this role"));
    } finally {
      await view.unmount();
    }
  });
});
