/**
 * Supabase egress, item 1: how many requests an open tab sends on its own.
 *
 * Everything a signed-in tab polls with runs here for real (the bell, the
 * message badge, the idle policy and the ended-session check) over the real
 * HostedApi and the real Supabase client. Only the network is a stand-in, and
 * it counts. The agency is the size of the busiest hosted one: 11 homes, 27
 * people, an administrator signed in.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/notifications/pollingRequests.test.tsx
 */
import { after, afterEach, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { JSDOM } from "jsdom";
import { createClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
const AGENCY = "agency-1";
const USER = "user-1";
const MINUTE = 60_000;

describe("requests sent by a tab nobody is touching", () => {
  let dom: JSDOM;
  let rtl: typeof import("@testing-library/react");
  let tabs = 0;
  let stopSharing = () => {};
  let visibility: "visible" | "hidden" = "visible";

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
    for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "localStorage", "sessionStorage", "MutationObserver"] as const) {
      Object.defineProperty(globalThis, name, {
        value: name === "window" ? dom.window : dom.window[name], configurable: true, writable: true,
      });
    }
    // The sign-in client opens one per instance and never closes it, which would
    // keep this process running after the last test.
    Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined, configurable: true, writable: true });
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });
    Object.defineProperty(dom.window.document, "visibilityState", { get: () => visibility });
    Object.defineProperty(dom.window.document, "hidden", { get: () => visibility === "hidden" });
    rtl = await import("@testing-library/react");
  });
  afterEach(() => {
    rtl.cleanup();
    stopSharing();
    mock.timers.reset();
    visibility = "visible";
  });
  after(() => dom.window.close());

  async function openTab() {
    mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: Date.parse("2027-01-04T18:00:00Z") });
    // IdleSession and its guard use the page's timers.
    dom.window.setInterval = globalThis.setInterval as never;
    dom.window.clearInterval = globalThis.clearInterval as never;
    const sites = Array.from({ length: 11 }, (_, i) => ({ id: `site-${i}`, name: `Home ${i}`, agency_id: AGENCY }));
    const notice = (id: string): Row => ({
      id, agency_id: AGENCY, user_id: USER, role_key: null, type: "training.assigned", title: id, body: "", deep_link: "/",
      entity_type: null, entity_id: null, dedupe_key: id, created_at: new Date().toISOString(), read_at: null, notification_reads: [],
    });
    const db = {
      roleKey: "administrator",
      signedIn: true,
      failing: new Set<string>(),
      tables: {
        agencies: [{ id: AGENCY, name: "Agency", status: "active", timezone: "America/Chicago" }],
        agency_roles: [
          { agency_id: AGENCY, template_key: "administrator", permissions: { "messages.use": true } },
          { agency_id: AGENCY, template_key: "dsp", permissions: { "messages.use": true } },
        ],
        sites,
        individuals: Array.from({ length: 27 }, (_, i) => ({
          id: `person-${i}`, full_name: `Person ${i}`, agency_id: AGENCY, site_id: `site-${i % 11}`, status: "active",
        })),
        notifications: [notice("first")],
        agency_idle_timeout: [{ agency_id: AGENCY, timeout_minutes: null }],
      } as Record<string, Row[]>,
    };
    const requests: string[] = [];
    const answer = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const path = url.pathname.replace(/^\/(rest|auth)\/v1\//, "");
      requests.push(path);
      if (db.failing.has(path)) return answer({ message: "down" }, 400);
      if (path === "user") return answer({ id: USER, email: "person@example.test", aud: "authenticated" });
      if (path === "rpc/password_session_active") return answer(db.signedIn);
      if (path === "rpc/login_context") {
        return answer({
          profile: { id: USER, full_name: "Signed-in person", email: "person@example.test" },
          membership: { agency_id: AGENCY, role: db.roleKey, role_key: db.roleKey, site_id: null, expires_on: null },
          agency: db.tables.agencies[0],
        });
      }
      if (path.startsWith("rpc/")) return answer(null);
      const rows = (db.tables[path] ?? []).filter((row) =>
        [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || !(key in row) || String(row[key]) === value.slice(3)));
      const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
      return one ? (rows.length ? answer(rows[0]) : answer({ code: "PGRST116", details: "The result contains 0 rows", message: "none" }, 406)) : answer(rows);
    };
    const storageKey = `sb-${++tabs}`;
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const expires = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
    const saved = new Map([[storageKey, JSON.stringify({
      access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: USER, exp: expires, session_id: "s" })}.c2ln`,
      refresh_token: "r", token_type: "bearer", expires_at: expires, expires_in: 3600, user: { id: USER },
    })]]);
    const client = createClient("http://backend.test", "anon", {
      global: { fetch: fetchStub as typeof fetch },
      auth: {
        autoRefreshToken: false, persistSession: true, detectSessionInUrl: false, storageKey,
        storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
      },
    });
    const { HostedApi } = await import("../../data/hostedApi");
    const { DataContext } = await import("../../data/DataProvider");
    const { useWorkspaceNotifications } = await import("./useWorkspaceNotifications");
    const { useMessageUnread } = await import("../messaging/useMessageUnread");
    const { default: IdleSession } = await import("../../security/IdleSession");
    const savedElsewhere = await import("../../data/savedElsewhere");
    savedElsewhere.shareSavesAs(`${AGENCY}:${USER}`);
    stopSharing = () => savedElsewhere.shareSavesAs(null);
    const api = new HostedApi(client);
    const state = { unread: -1, lost: false, bell: null as ReturnType<typeof useWorkspaceNotifications> | null };
    const session = { userId: USER, agencyId: AGENCY, mustChangePassword: false };
    const value = { api, session, workspace: {} } as unknown as import("../../data/DataProvider").DataContextValue;
    function Tab() {
      state.bell = useWorkspaceNotifications();
      state.unread = state.bell.unread;
      useMessageUnread();
      React.useEffect(() => api.watchSessionLoss(() => { state.lost = true; }), []);
      return null;
    }
    /** Until nothing more has been asked for a few turns of the event loop. */
    const settle = () => rtl.act(async () => {
      for (let quiet = 0, seen = requests.length; quiet < 4; quiet++) {
        await new Promise((resolve) => setImmediate(resolve));
        if (requests.length !== seen) { seen = requests.length; quiet = -1; }
      }
    });
    const view = rtl.render(
      <DataContext.Provider value={value}>
        <IdleSession api={api as never} agencyId={AGENCY} restored={false} onSignOut={() => {}}><Tab /></IdleSession>
      </DataContext.Provider>,
    );
    await settle();
    const pass = async (ms: number) => {
      for (let gone = 0; gone < ms; gone += 5_000) {
        await rtl.act(async () => mock.timers.tick(5_000));
        await settle();
      }
    };
    const show = async (next: "visible" | "hidden") => {
      visibility = next;
      await rtl.act(async () => { dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange")); });
      await settle();
    };
    /** Requests sent while `during` runs, by kind. */
    const count = async (during: () => Promise<void>) => {
      const from = requests.length;
      await during();
      const sent = requests.slice(from);
      const of = (path: string) => sent.filter((item) => item === path).length;
      return { all: sent.length, of };
    };
    const close = () => view.unmount();
    return { db, api, state, notice, pass, show, count, close, saved: () => savedElsewhere.tellOtherTabs("workspace") };
  }

  it("a hidden tab sends nothing at all for as long as it stays hidden", async (t) => {
    const tab = await openTab();
    await tab.show("hidden");
    const sent = await tab.count(() => tab.pass(10 * MINUTE));
    t.diagnostic(`hidden, 10 minutes: ${sent.all} requests`);
    assert.equal(sent.all, 0);
    tab.close();
  });

  it("a visible tab left alone sends a small fraction of what it did", async (t) => {
    const tab = await openTab();
    const sent = await tab.count(() => tab.pass(10 * MINUTE));
    t.diagnostic(`visible, 10 minutes: ${sent.all} requests; ended-session checks ${sent.of("rpc/password_session_active")}, `
      + `sign-in lookups ${sent.of("rpc/login_context")}, bell reads ${sent.of("notifications")}, consent sweeps ${sent.of("rpc/sweep_consent_alerts")}`);
    assert.ok(sent.of("notifications") >= 10, "the bell is still read every minute");
    assert.equal(sent.of("rpc/sweep_consent_alerts"), 2, "the full sweep runs every 5 minutes, like the server's own");
    assert.ok(sent.of("rpc/password_session_active") <= 60, "the ended-session check runs every 10 seconds");
    assert.ok(sent.all < 1_200, `${sent.all} requests in 10 minutes`);
    tab.close();
  });

  it("a visible tab shows a new notification within a minute", async () => {
    const tab = await openTab();
    assert.equal(tab.state.unread, 1);
    tab.db.tables.notifications.push(tab.notice("second"));
    await tab.pass(MINUTE);
    assert.equal(tab.state.unread, 2);
    tab.close();
  });

  it("coming back to the tab shows what arrived meanwhile, at once", async () => {
    const tab = await openTab();
    await tab.show("hidden");
    tab.db.tables.notifications.push(tab.notice("second"));
    await tab.pass(3 * MINUTE);
    assert.equal(tab.state.unread, 1);
    await tab.show("visible");
    assert.equal(tab.state.unread, 2);
    await tab.pass(MINUTE);
    tab.db.tables.notifications.push(tab.notice("third"));
    await tab.pass(MINUTE);
    assert.equal(tab.state.unread, 3, "and the minute reads go on");
    tab.close();
  });

  it("a role changed while the tab was hidden is used from the moment it is back", async () => {
    const tab = await openTab();
    assert.equal((await tab.api.getSession())!.roleKey, "administrator");
    await tab.show("hidden");
    tab.db.roleKey = "dsp";
    await tab.pass(MINUTE);
    await tab.show("visible");
    assert.equal((await tab.api.getSession())!.roleKey, "dsp");
    tab.close();
  });

  it("a role changed while the tab is in view is used within a minute", async () => {
    const tab = await openTab();
    tab.db.roleKey = "dsp";
    await tab.pass(MINUTE);
    assert.equal((await tab.api.getSession())!.roleKey, "dsp");
    tab.close();
  });

  it("a session ended elsewhere is noticed within 12 seconds in view, and at once on return", async () => {
    const inView = await openTab();
    inView.db.signedIn = false;
    await inView.pass(10_000);
    assert.equal(inView.state.lost, true);
    inView.close();
    mock.timers.reset();

    const away = await openTab();
    await away.show("hidden");
    away.db.signedIn = false;
    await away.show("visible");
    assert.equal(away.state.lost, true);
    away.close();
  });

  it("after a save, the next minute runs the full sweep instead of waiting for the fifth", async () => {
    const tab = await openTab();
    tab.saved();
    const sent = await tab.count(() => tab.pass(MINUTE));
    assert.equal(sent.of("rpc/sweep_consent_alerts"), 1);
    const next = await tab.count(() => tab.pass(MINUTE));
    assert.equal(next.of("rpc/sweep_consent_alerts"), 0, "once, not every minute after");
    tab.close();
  });

  it("a minute read that fails keeps the list and says nothing; the next one catches up", async () => {
    const tab = await openTab();
    tab.db.failing.add("notifications");
    tab.db.tables.notifications.push(tab.notice("second"));
    await tab.pass(MINUTE);
    assert.equal(tab.state.unread, 1);
    assert.equal(tab.state.bell!.error, null);
    await rtl.act(async () => { await tab.state.bell!.refresh(); });
    assert.ok(tab.state.bell!.error, "opening the bell does say so");
    tab.db.failing.clear();
    await tab.pass(MINUTE);
    assert.equal(tab.state.unread, 2);
    assert.equal(tab.state.bell!.error, null);
    tab.close();
  });

  it("a sweep that fails is tried again the next minute", async () => {
    const tab = await openTab();
    tab.db.failing.add("rpc/sweep_consent_alerts");
    await tab.pass(5 * MINUTE);
    tab.db.failing.clear();
    const sent = await tab.count(() => tab.pass(MINUTE));
    assert.equal(sent.of("rpc/sweep_consent_alerts"), 1);
    tab.close();
  });

  it("a shift note saved on the phone counts as a save, so its missing-note notice clears the next minute", async () => {
    const { savesSoFar, tellingSaves } = await import("../../data/savedElsewhere");
    const api = tellingSaves({ saveShiftNote: async () => "note-1", listNotifications: async () => [] });
    const before = savesSoFar();
    await api.listNotifications();
    assert.equal(savesSoFar(), before);
    await api.saveShiftNote();
    assert.equal(savesSoFar(), before + 1);
  });
});
