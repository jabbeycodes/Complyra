/**
 * Supabase egress: a reload after a save signed a new link for every
 * Individual's photo, so the browser downloaded pictures it was already
 * showing. The real HostedApi and Supabase client run here; only the network
 * is a stand-in, and it counts.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/photoLinks.test.ts
 */
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { reportFailedPhoto } from "./photoLinks";

const MINUTE = 60_000;
const SIGN = "object/sign/individual-photos";
type Row = Record<string, unknown>;

let tabs = 0;
function openTab(roleKey = "administrator") {
  const people: Record<string, { id: string; agencyId: string; roleKey: string }> = {
    ann: { id: "u-ann", agencyId: "a1", roleKey }, bea: { id: "u-bea", agencyId: "a1", roleKey },
  };
  const resident = (id: string): Row =>
    ({ id, agency_id: "a1", site_id: "s1", full_name: `Resident ${id}`, date_of_birth: "1990-04-05", status: "active" });
  const photo = (id: string, version = 1): Row =>
    ({ individual_id: id, agency_id: "a1", storage_path: `a1/${id}/${version}.jpg`, taken_on: `2026-12-0${version}`, ended_at: null });
  const net = {
    /** The paths each signing request asked for. */
    signed: [] as string[][],
    failing: false,
    photoReads: 0,
    beforeSigned: null as Promise<void> | null,
    people,
    tables: {
      sites: [{ id: "s1", agency_id: "a1", program_id: "p1", name: "House One", address: "" }],
      individuals: [resident("i1"), resident("i2")],
      individual_photos: [photo("i1"), photo("i2")],
      agency_roles: [{ agency_id: "a1", template_key: roleKey, name: roleKey, permissions: { "individuals.view": true } }],
    } as Record<string, Row[]>,
  };
  let links = 0;
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const path = url.pathname.replace(/^\/(rest|auth|functions|storage)\/v1\//, "");
    const headers = new Headers(init?.headers);
    if (path === "sign-in") {
      const who = people[String(JSON.parse(String(init?.body)).username).toLowerCase()];
      const token = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: who.id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, session_id: who.id })}.c2ln`;
      return answer({ access_token: token, refresh_token: who.id });
    }
    const token = headers.get("authorization")?.split(".")[1];
    const sub = token ? JSON.parse(Buffer.from(token, "base64url").toString()).sub : null;
    if (path === "user") return answer({ id: sub, email: "person@example.test", aud: "authenticated" });
    if (path === "logout") return new Response(null, { status: 204 });
    const me = Object.values(people).find((row) => row.id === sub);
    if (!me) return answer([]);
    if (path === SIGN) {
      const { paths, expiresIn } = JSON.parse(String(init?.body)) as { paths: string[]; expiresIn: number };
      assert.equal(expiresIn, 8 * 60 * 60);
      net.signed.push(paths);
      if (net.failing) return answer({ message: "down" }, 500);
      const body = paths.map((file) => ({ path: file, error: null, signedURL: `/object/sign/individual-photos/${file}?token=${++links}` }));
      await net.beforeSigned;
      return answer(body);
    }
    if (path === "rpc/login_context") {
      return answer({
        profile: { id: me.id, full_name: me.id, email: "person@example.test", must_change_password: false },
        membership: { agency_id: me.agencyId, role: me.roleKey, role_key: me.roleKey, site_id: null, expires_on: null },
        agency: { id: "a1", name: "Agency", status: "active" },
      });
    }
    if (path === "rpc/agency_scorecard") return answer({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (path.startsWith("rpc/")) return answer(null);
    if ((init?.method ?? "GET") !== "GET") return answer([], 201);
    if (path === "individual_photos") net.photoReads++;
    const rows = net.tables[path] ?? [];
    const one = headers.get("accept")?.includes("pgrst.object");
    return one ? answer(rows[0] ?? null) : answer(rows);
  };
  const saved = new Map<string, string>();
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: {
      autoRefreshToken: false, persistSession: true, detectSessionInUrl: false, storageKey: `sb-photo-${++tabs}`,
      storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
    },
  }));
  const signIn = (username: string) => api.signIn({ agencyCode: "TEST-MO", username, password: "x" });
  /** Loads the workspace, as a reload after a save does, and returns each photo's address. */
  const load = async () => {
    const session = await api.getSession();
    assert.ok(session);
    const view = await api.loadWorkspace(session);
    return Object.fromEntries(view.individuals.map((person) => [person.id, person.photoUrl]));
  };
  return { api, net, photo, signIn, load };
}

describe("photo links", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  beforeEach(() => {
    Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined, configurable: true, writable: true });
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-04T18:00:00Z") });
  });
  afterEach(() => {
    mock.timers.reset();
    if (original) Object.defineProperty(globalThis, "BroadcastChannel", original);
  });

  for (const roleKey of ["administrator", "program_manager", "house_manager", "nurse", "dsp"]) {
    it(`stay the same when a ${roleKey}'s workspace reloads, so no picture is downloaded again`, async () => {
      const tab = openTab(roleKey);
      await tab.signIn("ann");
      const first = await tab.load();
      assert.match(first.i1 ?? "", /i1\/1\.jpg\?token=/);
      assert.match(first.i2 ?? "", /i2\/1\.jpg\?token=/);
      const reads = tab.net.photoReads;
      assert.deepEqual(await tab.load(), first);
      assert.equal(tab.net.signed.length, 1);
      assert.equal(tab.net.photoReads, reads + 1, "who has which photo is still read every time");
    });
  }

  it("are signed for a new or replaced photo only", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    tab.net.tables.individual_photos = [tab.photo("i1"), tab.photo("i2", 2)];
    const second = await tab.load();
    assert.equal(second.i1, first.i1);
    assert.match(second.i2 ?? "", /i2\/2\.jpg/);
    assert.deepEqual(tab.net.signed[1], ["a1/i2/2.jpg"]);
  });

  it("go when the photo is removed or may no longer be read, and are signed again if it returns", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    tab.net.tables.individual_photos = [tab.photo("i1")];
    assert.deepEqual(await tab.load(), { i1: first.i1, i2: null });
    tab.net.tables.individual_photos = [tab.photo("i1"), tab.photo("i2")];
    const back = await tab.load();
    assert.ok(back.i2 && back.i2 !== first.i2);
  });

  it("are signed again after an hour, long before they expire", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    mock.timers.tick(59 * MINUTE);
    assert.deepEqual(await tab.load(), first);
    mock.timers.tick(MINUTE);
    const later = await tab.load();
    assert.notEqual(later.i1, first.i1);
    assert.notEqual(later.i2, first.i2);
  });

  it("are signed again when the picture did not load", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    reportFailedPhoto(first.i1!);
    const second = await tab.load();
    assert.notEqual(second.i1, first.i1);
    assert.equal(second.i2, first.i2);
    assert.deepEqual(await tab.load(), second);
  });

  it("are asked for again when signing failed", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    tab.net.failing = true;
    assert.deepEqual(await tab.load(), { i1: null, i2: null });
    tab.net.failing = false;
    assert.ok((await tab.load()).i1);
  });

  it("stay when another tab saves", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    tab.api.forgetReferenceData();
    assert.deepEqual(await tab.load(), first);
  });

  it("never reach the next person who signs in", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    await tab.api.signOut();
    await tab.signIn("bea");
    assert.notEqual((await tab.load()).i1, first.i1);
  });

  it("are not kept when they arrive after the person signed out", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    let release = () => {};
    tab.net.beforeSigned = new Promise((resolve) => { release = resolve; });
    const early = tab.load();
    while (!tab.net.signed.length) await new Promise((resolve) => setImmediate(resolve));
    await tab.api.signOut();
    tab.net.beforeSigned = null;
    await tab.signIn("bea");
    await tab.api.getSession();
    release();
    const annSaw = await early;
    assert.notEqual((await tab.load()).i1, annSaw.i1);
  });

  it("are signed again when the same person's role changes", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.load();
    tab.net.people.ann.roleKey = "program_manager";
    mock.timers.tick(20_000);
    assert.notEqual((await tab.load()).i1, first.i1);
  });
});
