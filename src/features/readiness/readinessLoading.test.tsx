/**
 * T819: "Checking readiness…" always ends, in a verdict or in a plain failure,
 * and one failed read never answers for the next one. Test people are generic.
 */
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { installDom, settle } from "../dashboards/dashboardTestHarness";
import type { ReadinessStore } from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";

let dom: JSDOM;
let React: typeof import("react");
let Hooks: typeof import("./useStaffReadiness");
let Verdict: typeof import("./ReadinessVerdict");
let notifyReadinessChanged: typeof import("../../data/readinessSignal").notifyReadinessChanged;
before(async () => {
  dom = installDom();
  React = await import("react");
  Hooks = await import("./useStaffReadiness");
  Verdict = await import("./ReadinessVerdict");
  ({ notifyReadinessChanged } = await import("../../data/readinessSignal"));
});
after(() => dom.window.close());
beforeEach(() => Hooks.resetReadinessCache());

const session = { userId: "hr1", agencyId: "a1", roleKey: "hr", role: "hr", permissions: {} } as unknown as SessionUser;
const never = () => new Promise<never>(() => {});

function storeWith(over: Record<string, unknown> = {}): ReadinessStore {
  return {
    listReadinessRequirements: async () => [],
    getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
    listBinderDocuments: async () => [],
    getEmergencyContact: async () => null,
    listDocuments: async () => [],
    listDocumentAcks: async () => [],
    ...over,
  } as unknown as ReadinessStore;
}

/** The Staff list's cells, one per person, over one store. */
async function mountCells(store: ReadinessStore, ids: string[]) {
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const deps = { store, api: null };
  await React.act(async () => {
    root.render(
      <>{ids.map((id) => (
        <p key={id} data-id={id}>
          <Verdict.StaffReadinessLoaderCell staffId={id} roleKey="dsp" session={session} compact deps={deps} />
        </p>
      ))}</>,
    );
  });
  await settle(3);
  return {
    text: (id: string) => host.querySelector(`[data-id="${id}"]`)!.textContent ?? "",
    unmount: async () => {
      await React.act(async () => root.unmount());
      host.remove();
    },
  };
}

/** Holds the readiness time limits so a test can fire them. */
function holdLimits() {
  const real = globalThis.setTimeout;
  const limits: (() => void)[] = [];
  const patched = mock.method(globalThis, "setTimeout", ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms !== Hooks.READINESS_LIMIT_MS) return real(fn, ms, ...rest);
    limits.push(fn);
    return real(() => {}, 0);
  }) as never);
  return {
    fire: () => React.act(async () => limits.splice(0).forEach((fn) => fn())),
    restore: () => patched.mock.restore(),
  };
}

test("one person's read that never answers does not hold the other rows, and ends as a failure", async () => {
  const limits = holdLimits();
  const cells = await mountCells(
    storeWith({ getEmergencyContact: (id: string) => (id === "s2" ? never() : Promise.resolve(null)) }),
    ["s1", "s2"],
  );
  assert.match(cells.text("s1"), /NOT READY/);
  assert.match(cells.text("s2"), /Checking readiness/);
  await limits.fire();
  assert.match(cells.text("s2"), /could not be checked/);
  assert.match(cells.text("s1"), /NOT READY/);
  limits.restore();
  await cells.unmount();
});

test("evidence changing while a read is stuck starts a fresh read that resolves", async () => {
  const limits = holdLimits();
  let stuck = true;
  const cells = await mountCells(storeWith({ getEmergencyContact: () => (stuck ? never() : Promise.resolve(null)) }), ["s1"]);
  assert.match(cells.text("s1"), /Checking readiness/);
  stuck = false;
  await React.act(async () => notifyReadinessChanged());
  await settle(3);
  assert.match(cells.text("s1"), /NOT READY/);
  limits.restore();
  await cells.unmount();
});

test("opening the page again after a failed requirements read asks again", async () => {
  let fail = true;
  const store = storeWith({
    listReadinessRequirements: async () => {
      if (fail) throw new Error("The connection dropped.");
      return [];
    },
  });
  const first = await mountCells(store, ["s1", "s2"]);
  assert.match(first.text("s1"), /could not be checked: The connection dropped/);
  await first.unmount();
  fail = false;
  const again = await mountCells(store, ["s1", "s2"]);
  assert.match(again.text("s1"), /NOT READY/);
  assert.match(again.text("s2"), /NOT READY/);
  await again.unmount();
});

test("picking a second person is 'checking' until their verdict lands, never 'not checked'", async () => {
  const { createRoot } = await import("react-dom/client");
  const store = storeWith({ getEmergencyContact: (id: string) => (id === "s2" ? never() : Promise.resolve(null)) });
  const limits = holdLimits();
  const host = document.createElement("div");
  const root = createRoot(host);
  let state: import("./useStaffReadiness").StaffReadinessState | null = null;
  function Probe({ id }: { id: string }) {
    state = Hooks.useStaffReadiness(session, [{ userId: id, roleKey: "dsp" }], { store, api: null });
    return null;
  }
  await React.act(async () => root.render(<Probe id="s1" />));
  await settle(3);
  assert.deepEqual([state!.loading, state!.byStaff.has("s1")], [false, true]);
  await React.act(async () => root.render(<Probe id="s2" />));
  await settle(3);
  assert.deepEqual([state!.loading, state!.byStaff.has("s2")], [true, false]);
  await limits.fire();
  assert.equal(state!.loading, false);
  assert.ok(state!.error);
  limits.restore();
  await React.act(async () => root.unmount());
});
