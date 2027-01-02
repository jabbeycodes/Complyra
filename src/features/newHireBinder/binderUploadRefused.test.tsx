/**
 * F-720-3: a visitor to the shared demo pressed Upload on the binder's Form
 * I-9 row and saw nothing. The save was refused, as it should be, but the
 * refusal was written above the whole binder, out of sight of the row. It
 * belongs beside the button that was pressed.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { apiWith, installDom, renderWithData } from "../dashboards/dashboardTestHarness";
import { DEMO_READ_ONLY_MESSAGE } from "../../data/demoReadOnly";
import { createHrStore, type HrStore } from "../../data/hrStore";
import { I9_BINDER_ITEM } from "../../data/newHireBinder";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

let dom: JSDOM;
before(() => {
  dom = installDom();
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, writable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
      clear: () => kept.clear(),
    },
  });
});
after(() => {
  delete (globalThis as Record<string, unknown>).localStorage;
  dom.window.close();
});

const session = {
  userId: "u1", agencyId: "a1", fullName: "Test Manager", roleKey: "administrator", agencyStatus: "active",
} as unknown as SessionUser;
const workspace = {
  staff: [], sites: [], individuals: [], planStacks: [], plans: [], requirements: [], assignmentSiteIds: [],
  branding: { logoUrl: null },
} as unknown as WorkspaceView;

/** Nothing on file for this person. */
const api = apiWith({ listCertificates: async () => [], getStaffTrainingProfile: async () => null });

/** The real store, except that a file is answered as the shared demo answers it. */
function demoStore() {
  const real = createHrStore({ agencyId: "a1", userId: "u1", roleKey: "administrator" });
  const sent: string[] = [];
  const store = new Proxy(real, {
    get: (target, name) => name === "uploadBinderDocument"
      ? async (input: { itemKey: string }) => {
          sent.push(input.itemKey);
          throw new Error(DEMO_READ_ONLY_MESSAGE);
        }
      : Reflect.get(target, name),
  }) as HrStore;
  return { store, sent };
}

async function chooseFile(row: Element) {
  const { act } = await import("react");
  const input = row.querySelector('input[type="file"]') as HTMLInputElement;
  assert.ok(input, "the Form I-9 row takes a file");
  Object.defineProperty(input, "files", {
    configurable: true, value: [new File(["%PDF"], "i9.pdf", { type: "application/pdf" })],
  });
  await act(async () => {
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function refusedUpload(element: (store: HrStore) => React.ReactElement, rowSelector: string) {
  const { store, sent } = demoStore();
  const view = await renderWithData(element(store), { api, session, workspace });
  await view.settle(5);
  const row = () => {
    const rows = [...view.container.querySelectorAll(rowSelector)];
    const found = rows.find((el) => el.textContent?.includes(I9_BINDER_ITEM.label));
    assert.ok(found, "the binder shows the Form I-9 row");
    return found;
  };
  assert.deepEqual([...view.container.querySelectorAll('[role="alert"]')].map((el) => el.textContent), []);
  await chooseFile(row());
  assert.deepEqual(sent, [I9_BINDER_ITEM.key]);
  const alerts = [...view.container.querySelectorAll('[role="alert"]')];
  assert.deepEqual(alerts.map((el) => el.textContent?.trim()), [DEMO_READ_ONLY_MESSAGE], "said once, in the demo's own words");
  assert.ok(row().contains(alerts[0]), "the refusal sits in the row whose button was pressed");
  assert.ok(alerts[0].querySelector("svg"), "an icon goes with the words");
  await view.cleanup();
}

test("computer binder: a refused Form I-9 upload says why in its own row", async () => {
  const { BinderTab } = await import("./BinderPanel");
  await refusedUpload((store) => (
    <BinderTab
      session={session}
      store={store}
      staffList={[{ userId: "u1", fullName: "Test Manager", roleKey: "administrator", siteId: null }] as never}
      onJumpToTab={() => {}}
    />
  ), ".hub-list-item");
});

test("phone binder: a refused Form I-9 upload says why in its own row", async () => {
  const { default: MobileBinder } = await import("../mobile/MobileBinder");
  await refusedUpload((store) => (
    <MobileBinder api={api} store={store} session={session} onBack={() => {}} />
  ), ".msh-row");
});
