/**
 * Supabase egress, item 4: reference data (roles, requirements, agency rules
 * and settings) is asked for once, not on every screen open and every reload
 * after a save. The real HostedApi, rules store and Supabase client run here;
 * only the network is a stand-in, and it counts.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/referenceRequests.test.ts
 */
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { SupabaseRulesStore } from "./rulesStore";

type Row = Record<string, unknown>;
const MINUTE = 60_000;
const LOGO = "object/agency-assets/agency/a1/logo.png";
/** What a reload after a save asked for again although nobody had changed it. */
const REFERENCE = [
  "agency_roles", "requirement_definitions", "programs", "agency_monthly_due", "agency_branding", "rpc/effective_rules", LOGO,
];

function person(id: string, agencyId: string, roleKey = "administrator") {
  return { id, agencyId, roleKey, mustChangePassword: false };
}

let tabs = 0;
function openTab() {
  const people: Record<string, ReturnType<typeof person>> = {
    ann: person("u-ann", "a1"), bea: person("u-bea", "a1"), cy: person("u-cy", "a2"),
  };
  const agencyRows = (agency: string) => ({
    agencies: { id: agency, name: `Agency ${agency}`, status: "active", phone: `phone ${agency}` },
    agency_roles: { agency_id: agency, template_key: "dsp", name: `DSP ${agency}`, permissions: { "messages.use": true } },
    programs: { id: `p-${agency}`, agency_id: agency, name: `Program ${agency}` },
    sites: { id: `s-${agency}`, agency_id: agency, program_id: `p-${agency}`, name: `Home ${agency}`, address: "" },
    individuals: { id: `i-${agency}`, agency_id: agency, site_id: `s-${agency}`, full_name: `Resident ${agency}`, status: "active" },
    requirement_definitions: {
      id: `r-${agency}`, agency_id: agency, individual_id: `i-${agency}`, site_id: `s-${agency}`, title: `Plan ${agency}`,
      category: "PCSP acknowledgments", status: "pending_review", due_on: "2027-06-01", frequency: "Yearly", source_page: 1,
    },
    agency_monthly_due: { agency_id: agency, equipment_day: 10, drill_day: 10, safety_day: 10 },
    agency_branding: { agency_id: agency, logo_path: `agency/${agency}/logo.png` },
    agency_signature_settings: { agency_id: agency, allow_draw: true, allow_type: true, allow_upload: true },
  });
  const tables: Record<string, Row[]> = {};
  for (const agency of ["a1", "a2"]) {
    for (const [table, row] of Object.entries(agencyRows(agency))) (tables[table] ??= []).push(row);
  }
  const net = {
    requests: [] as string[], tables, people, rule: 30, logo: "first",
    failing: new Set<string>(),
    /** Requests to these paths have their answer fixed on arrival and wait to deliver it. */
    held: new Map<string, Promise<void>>(),
    count: (path: string) => net.requests.filter((asked) => asked === path).length,
  };
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const tokenFor = (id: string) => `${part({ alg: "HS256", typ: "JWT" })}.${part({
    sub: id, exp: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, session_id: id,
  })}.c2ln`;
  const respond = (path: string, url: URL, init: RequestInit | undefined): Response => {
    const headers = new Headers(init?.headers);
    const token = headers.get("authorization")?.split(".")[1];
    const sub = token ? JSON.parse(Buffer.from(token, "base64url").toString()).sub : null;
    const me = Object.values(people).find((row) => row.id === sub);
    if (net.failing.has(path)) return answer({ message: "down" }, 400);
    if (path === "sign-in") {
      const who = people[String(JSON.parse(String(init?.body)).username).toLowerCase()];
      return answer({ access_token: tokenFor(who.id), refresh_token: who.id });
    }
    if (path === "user") return answer({ id: sub, email: "person@example.test", aud: "authenticated" });
    if (path === "logout") return new Response(null, { status: 204 });
    if (!me) return answer([]);
    if (path === "rpc/login_context") {
      return answer({
        profile: { id: me.id, full_name: me.id, email: "person@example.test", must_change_password: me.mustChangePassword },
        membership: { agency_id: me.agencyId, role: me.roleKey, role_key: me.roleKey, site_id: null, expires_on: null },
        agency: tables.agencies.find((row) => row.id === me.agencyId),
      });
    }
    if (path === "rpc/effective_rules") {
      return answer([{ key: "prn.followup_minutes", value: net.rule, lock: "agency", source: "agency" }]);
    }
    if (path === "rpc/agency_scorecard") return answer({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (path.startsWith("rpc/")) return answer(null);
    if (path === LOGO && (init?.method ?? "GET") === "GET") return new Response(net.logo, { headers: { "content-type": "image/png" } });
    const method = init?.method ?? "GET";
    const rows = (tables[path] ??= []).filter((row) =>
      [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || !(key in row) || String(row[key]) === value.slice(3)));
    if (path.startsWith("object/")) return answer({ Id: "1", Key: path });
    const body = init?.body ? JSON.parse(String(init.body)) as Row : {};
    if (method === "PATCH") rows.forEach((row) => Object.assign(row, body));
    if (method === "POST") {
      const same = Object.keys(body).includes("agency_id") && path.startsWith("agency_")
        ? tables[path].find((row) => row.agency_id === body.agency_id) : undefined;
      if (same) Object.assign(same, body);
      else tables[path].push({ id: `new-${tables[path].length}`, ...body });
      return answer([body], 201);
    }
    // Row-level security: a member sees only the rows of their own agency.
    const mine = rows.filter((row) => (row.agency_id ?? row.id) === me.agencyId);
    const one = headers.get("accept")?.includes("pgrst.object");
    return one ? (mine.length ? answer(mine[0]) : answer({ code: "PGRST116", details: "The result contains 0 rows", message: "none" }, 406)) : answer(mine);
  };
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const path = url.pathname.replace(/^\/(rest|auth|functions|storage)\/v1\//, "");
    if ((init?.method ?? "GET") === "GET" || path.startsWith("rpc/")) net.requests.push(path);
    const held = net.held.get(path);
    const response = respond(path, url, init);
    await held;
    return response;
  };
  const saved = new Map<string, string>();
  const client = createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: {
      autoRefreshToken: false, persistSession: true, detectSessionInUrl: false, storageKey: `sb-ref-${++tabs}`,
      storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
    },
  });
  const api = new HostedApi(client);
  const rules = new SupabaseRulesStore(client);
  const signIn = (username: string) => api.signIn({ agencyCode: "TEST-MO", username, password: "x" });
  /** What a screen open or a reload after a save does. */
  const open = async () => {
    const session = await api.getSession();
    assert.ok(session);
    return api.loadWorkspace(session);
  };
  /** Let background reads land. */
  const settle = async () => {
    for (let quiet = 0, seen = net.requests.length; quiet < 6; quiet++) {
      await new Promise((resolve) => setImmediate(resolve));
      if (net.requests.length !== seen) { seen = net.requests.length; quiet = -1; }
    }
  };
  const hold = (path: string) => {
    let release = () => {};
    net.held.set(path, new Promise((resolve) => { release = resolve; }));
    return () => { net.held.delete(path); release(); };
  };
  return { api, client, net, rules, signIn, open, settle, hold };
}

describe("reference data", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  beforeEach(() => {
    // The sign-in client opens one per instance and never closes it, which
    // would keep this process running after the last test.
    Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined, configurable: true, writable: true });
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-04T18:00:00Z") });
  });
  afterEach(() => {
    mock.timers.reset();
    if (original) Object.defineProperty(globalThis, "BroadcastChannel", original);
  });

  it("is not asked for again when nothing changed", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const first = await tab.open();
    tab.net.requests.length = 0;
    const second = await tab.open();
    assert.deepEqual(REFERENCE.filter((path) => tab.net.count(path) > 0), []);
    assert.deepEqual(second.roles, first.roles);
    assert.deepEqual(second.requirements, first.requirements);
    assert.equal(second.branding.logoUrl, first.branding.logoUrl);
    assert.ok(tab.net.count("individuals") > 0, "records are still read every time");
  });

  it("is asked for once by screens that open together or one after another", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    tab.net.requests.length = 0;
    await Promise.all([tab.rules.agencyRules("a1"), tab.rules.agencyRules("a1")]);
    await tab.rules.agencyRules("a1");
    await tab.api.getSignatureSettings();
    await tab.api.getSignatureSettings();
    assert.equal(tab.net.count("rpc/effective_rules"), 1);
    assert.equal(tab.net.count("agency_signature_settings"), 1);
  });

  it("is read again after the save that changes it", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    await tab.api.getSignatureSettings();

    await tab.api.updateAgencyRole("dsp", { "messages.use": false } as never);
    assert.equal((await tab.open()).roles.find((role) => role.key === "dsp")?.permissions["messages.use"], false);

    await tab.api.updateMonthlyDueSettings({ equipmentDay: 3, drillDay: 4, safetyDay: 5 });
    assert.equal((await tab.open()).monthlyDue.drillDay, 4);

    await tab.api.updateRequirement("r-a1", { title: "Corrected" });
    assert.equal((await tab.open()).requirements[0].title, "Corrected");

    await tab.api.approveRequirement("r-a1");
    assert.notEqual((await tab.open()).requirements[0].status, "Pending review");

    await tab.api.completeRequirement("r-a1", "Done");
    assert.equal((await tab.open()).requirements[0].status, "Compliant");

    const logo = (await tab.open()).branding.logoUrl;
    tab.net.logo = "second";
    await tab.api.uploadAgencyLogo(new File(["second"], "logo.png", { type: "image/png" }));
    assert.notEqual((await tab.open()).branding.logoUrl, logo);
    await tab.api.removeAgencyLogo();
    assert.equal((await tab.open()).branding.logoUrl, null);

    await tab.api.updateSignatureSettings({ allowDraw: true, allowType: false, allowUpload: true });
    assert.equal((await tab.api.getSignatureSettings()).allowType, false);

    await tab.rules.agencyRules("a1");
    tab.net.rule = 7;
    await tab.rules.setRule({ agencyId: "a1", key: "prn.followup_minutes", value: 7, reason: "Shorter" }).catch((error) => {
      assert.fail(`the rule was not saved: ${error.message}`);
    });
    assert.equal((await tab.rules.agencyRules("a1"))[0].value, 7);
  });

  it("is read again even when a save fails half way", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.failing.add("audit_events");
    tab.net.failing.add("rpc/log_audit_event");
    await tab.api.updateRequirement("r-a1", { title: "Corrected" }).catch(() => {});
    tab.net.failing.clear();
    assert.equal((await tab.open()).requirements[0].title, "Corrected");
  });

  it("does not keep an answer that was on its way when the save landed", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const release = tab.hold("agency_signature_settings");
    const early = tab.api.getSignatureSettings();
    await tab.settle();
    tab.net.held.delete("agency_signature_settings");
    await tab.api.updateSignatureSettings({ allowDraw: true, allowType: false, allowUpload: true });
    release();
    await early;
    assert.equal((await tab.api.getSignatureSettings()).allowType, false);
  });

  it("never reaches the next person who signs in, of the same agency or another", async () => {
    for (const next of ["bea", "cy"]) {
      const tab = openTab();
      await tab.signIn("ann");
      await tab.open();
      await tab.api.getSignatureSettings();
      await tab.api.signOut();
      tab.net.requests.length = 0;
      await tab.signIn(next);
      const view = await tab.open();
      await tab.api.getSignatureSettings();
      for (const path of [...REFERENCE.filter((asked) => asked !== LOGO), "agency_signature_settings"]) {
        assert.ok(tab.net.count(path) > 0, `${next} was given ${path} without asking`);
      }
      assert.equal(view.requirements[0].title, next === "cy" ? "Plan a2" : "Plan a1");
    }
  });

  it("drops an answer still on its way when the person signs out", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    const release = tab.hold("agency_signature_settings");
    const early = tab.api.getSignatureSettings();
    await tab.settle();
    tab.net.held.delete("agency_signature_settings");
    await tab.api.signOut();
    await tab.signIn("bea");
    await tab.api.getSession();
    release();
    await early;
    tab.net.requests.length = 0;
    await tab.api.getSignatureSettings();
    assert.equal(tab.net.count("agency_signature_settings"), 1);
  });

  it("is dropped when the same person's role changes", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.people.ann.roleKey = "program_manager";
    mock.timers.tick(20_000);
    tab.net.requests.length = 0;
    await tab.open();
    assert.equal(tab.net.count("programs"), 1);
    assert.equal(tab.net.count("requirement_definitions"), 1);
  });

  it("stays when the browser only comes back to the tab", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    const { data } = await tab.client.auth.getSession();
    // The sign-in client announces SIGNED_IN again each time the tab is shown.
    await tab.client.auth.setSession({ access_token: data.session!.access_token, refresh_token: data.session!.refresh_token });
    tab.net.requests.length = 0;
    await tab.open();
    assert.deepEqual(REFERENCE.filter((path) => path !== "agency_roles" && tab.net.count(path) > 0), []);
  });

  it("shows what it has while it checks an older copy, then says what changed", async () => {
    const tab = openTab();
    let changes = 0;
    tab.api.watchReferenceData?.(() => { changes++; });
    await tab.signIn("ann");
    await tab.open();

    // Nothing changed: checked in the background, nobody is disturbed.
    mock.timers.tick(6 * MINUTE);
    tab.net.requests.length = 0;
    await tab.open();
    await tab.settle();
    assert.equal(tab.net.count("agency_monthly_due"), 1);
    assert.equal(changes, 0);

    // A colleague changed it on another device.
    tab.net.tables.agency_monthly_due[0].drill_day = 22;
    mock.timers.tick(6 * MINUTE);
    assert.equal((await tab.open()).monthlyDue.drillDay, 10);
    await tab.settle();
    assert.equal(changes, 1);
    tab.net.requests.length = 0;
    assert.equal((await tab.open()).monthlyDue.drillDay, 22);
    assert.equal(tab.net.count("agency_monthly_due"), 0);
  });

  it("is waited for when the copy is too old to show", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.tables.agency_monthly_due[0].drill_day = 22;
    mock.timers.tick(31 * MINUTE);
    assert.equal((await tab.open()).monthlyDue.drillDay, 22);
  });

  it("is not kept when the read failed", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    tab.net.failing.add("agency_signature_settings");
    await assert.rejects(tab.api.getSignatureSettings());
    tab.net.failing.clear();
    assert.equal((await tab.api.getSignatureSettings()).allowDraw, true);
  });

  it("never shows requirements older than a minute", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.tables.requirement_definitions[0].title = "Changed by a colleague";
    mock.timers.tick(MINUTE + 1);
    assert.equal((await tab.open()).requirements[0].title, "Changed by a colleague");
  });

  it("reads requirements again when the people this person may open changed", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.tables.individuals.push({ id: "i-new", agency_id: "a1", site_id: "s-a1", full_name: "New resident", status: "active" });
    tab.net.tables.requirement_definitions.push({ ...tab.net.tables.requirement_definitions[0], id: "r-new", individual_id: "i-new", title: "New plan" });
    assert.ok((await tab.open()).requirements.some((row) => row.title === "New plan"));
    // Access taken away: the requirement goes with the person.
    tab.net.tables.individuals.pop();
    tab.net.tables.requirement_definitions.pop();
    assert.ok(!(await tab.open()).requirements.some((row) => row.title === "New plan"));
  });

  it("uses the rules as they are now to decide what may be saved", async () => {
    const tab = openTab();
    await tab.signIn("ann");
    await tab.open();
    tab.net.requests.length = 0;
    await tab.api.awardRecognitionPoints({ recipientId: "u-bea", points: 1, reason: "Thanks" }).catch(() => {});
    assert.equal(tab.net.count("rpc/effective_rules"), 1);
  });

  describe("the whole role list", () => {
    /** One workspace load on its own: the sign-in look-up reads the person's own role, and is not counted. */
    const load = async (tab: ReturnType<typeof openTab>) => {
      const session = await tab.api.getSession();
      assert.ok(session);
      tab.net.requests.length = 0;
      return tab.api.loadWorkspace(session);
    };
    /** Roles & access saved on another device. */
    const setRole = (tab: ReturnType<typeof openTab>, roleKey: string, canManage: boolean) => {
      const kept = tab.net.tables.agency_roles.filter((row) => row.template_key !== roleKey);
      tab.net.tables.agency_roles = [...kept, {
        agency_id: "a1", template_key: roleKey, name: roleKey, permissions: { "individuals.view": true, "roles.manage": canManage },
      }];
      mock.timers.tick(MINUTE);
    };

    for (const roleKey of ["program_manager", "house_manager", "nurse", "dsp"]) {
      it(`is not downloaded for a ${roleKey}, who cannot open Roles & access`, async () => {
        const tab = openTab();
        tab.net.people.ann.roleKey = roleKey;
        await tab.signIn("ann");
        const workspace = await load(tab);
        assert.equal(tab.net.count("agency_roles"), 0);
        assert.equal(workspace.individuals.length, 1, "the rest of the workspace still loads");
      });
    }

    it("is downloaded once for an administrator", async () => {
      const tab = openTab();
      await tab.signIn("ann");
      const workspace = await load(tab);
      assert.equal(tab.net.count("agency_roles"), 1);
      assert.deepEqual(workspace.roles.map((role) => role.name), ["DSP a1"]);
    });

    it("follows the agency's own setting, not the role's name", async () => {
      const tab = openTab();
      tab.net.people.ann.roleKey = "house_manager";
      setRole(tab, "house_manager", true);
      await tab.signIn("ann");
      assert.deepEqual((await load(tab)).roles.map((role) => role.key), ["dsp", "house_manager"]);

      setRole(tab, "house_manager", false);
      assert.deepEqual((await load(tab)).roles, []);
      assert.equal(tab.net.count("agency_roles"), 0);

      setRole(tab, "house_manager", true);
      assert.equal((await load(tab)).roles.length, 2, "access given later brings the list with it");
    });
  });
});
