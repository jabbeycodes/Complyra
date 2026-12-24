/**
 * T535 + T536 (Abbey discharge PM leg, 2026-12-19) — discharge privacy.
 *
 * T535: an Activity search for a person's name must not land on the entries
 * that withhold the person (discharge / re-admission / move / person-level
 * staff assignment). The hosted retest hit it with a person whose name words
 * also occur in the entry: the house words in the detail and "individual" in
 * the action "individual.discharged". Generic searches still find the entries.
 *
 * T536: the discharge history (reason, note, house, who; no dates) stays
 * readable after a re-admission, for archive readers only.
 *
 * Parity: supabase/tests/discharge_privacy.sql. Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import {
  PERSON_WITHHELD_ACTIONS,
  activitySearchNamesPerson,
  activitySearchTerms,
  activityWithholdsPerson,
} from "./activityQuery";

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
const storeOf = (local: LocalApi) => (local as unknown as { store: MemoryStore }).store;
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id);

/* ------------------------------------------------------------------ */
/* Shared rule                                                         */
/* ------------------------------------------------------------------ */

test("T535: the entries that withhold a person, and when the words name a person", () => {
  for (const action of PERSON_WITHHELD_ACTIONS) assert.ok(activityWithholdsPerson({ action }));
  assert.ok(activityWithholdsPerson({ action: "staff_assignment.removed", metadata: { individual_id: "p1" } }));
  assert.ok(!activityWithholdsPerson({ action: "staff_assignment.removed", metadata: { site_id: "h1" } }),
    "a house-level assignment entry names no person");
  assert.ok(!activityWithholdsPerson({ action: "individual.created" }), "the admission entry names the person openly");
  assert.ok(!activityWithholdsPerson({ action: "timecard.approved" }));

  const names = ["Sample Person One", "Test Resident"];
  assert.equal(activitySearchNamesPerson(activitySearchTerms("sample person"), names), true);
  assert.equal(activitySearchNamesPerson(activitySearchTerms("SAMPLE"), names), true, "one word of a name is a name search");
  assert.equal(activitySearchNamesPerson(activitySearchTerms("sample resident"), names), false,
    "the words must all sit in ONE person's name");
  assert.equal(activitySearchNamesPerson(activitySearchTerms("discharged"), names), false);
  assert.equal(activitySearchNamesPerson([], names), false);
});

/* ------------------------------------------------------------------ */
/* Local store                                                         */
/* ------------------------------------------------------------------ */

/**
 * A person named like the hosted retest's: the house's own words plus
 * "Individual", so every word of the name also appears in the discharge
 * entry ("individual.discharged" + "... from <house> ...").
 */
async function dischargedLookalike(atSiteOf?: string) {
  const local = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const store = storeOf(local);
  let siteId: string | null = null;
  if (atSiteOf) {
    siteId = (await new LocalApi(store).signIn(login(atSiteOf))).siteId;
  }
  const admin = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await local.loadWorkspace(admin);
  const person = workspace.individuals.find((row) => (siteId ? row.siteId === siteId : Boolean(row.siteId)))!;
  const house = workspace.sites.find((row) => row.id === person.siteId)!;
  const houseWord = house.name.split(/\s+/)[0];
  const name = `${houseWord} Individual`;
  store.db.individuals.find((row) => row.id === person.id)!.fullName = name;
  await local.dischargeIndividual({ individualId: person.id, reasonKey: "moved_to_another_provider", note: "Moved near family" });
  const entry = store.db.audit.find((row) => row.action === "individual.discharged" && row.targetId === person.id)!;
  assert.ok(entry, "the discharge wrote its Activity entry");
  assert.ok(!entry.detail.includes(name), "the entry never names the person");
  return { local, store, admin, person, house, name, entry };
}

test("T535: a search for the person's name does not land on their discharge entry", async () => {
  const { local, admin, name, entry, house } = await dischargedLookalike();

  // Before the fix every word matched (house word in the detail, "individual" in the action).
  const terms = activitySearchTerms(name);
  assert.ok(terms.every((term) => entry.action.includes(term) || entry.detail.toLowerCase().includes(term)),
    "the fixture reproduces the retest: each name word occurs in the entry");

  const byName = await local.searchActivity(admin, name);
  assert.ok(!ids(byName).includes(entry.id), "the name search leaves the discharge entry out");
  const byFirstWord = await local.searchActivity(admin, name.split(" ")[1]);
  assert.ok(!ids(byFirstWord).includes(entry.id), "so does a search for one word of the name");

  // Generic searches still find it.
  assert.ok(ids(await local.searchActivity(admin, "discharged")).includes(entry.id), '"discharged" finds it');
  assert.ok(ids(await local.searchActivity(admin, "individual discharged")).includes(entry.id), "the action words find it");
  assert.ok(ids(await local.searchActivity(admin, house.name)).includes(entry.id), "the house name finds it");
  assert.ok(ids(await local.searchActivity(admin, "another provider")).includes(entry.id), "the reason finds it");
  // And the latest list (no search) shows it as before.
  assert.ok(ids(await local.listActivity(admin, { limit: 500 })).includes(entry.id));
});

test("T535: the same rule holds for re-admission and for a reader who cannot open the person", async () => {
  const { local, store, admin, person, name } = await dischargedLookalike();
  const birch = await local.createSite({ name: "Birch House", address: "4 Birch Street", programName: "Residential services" });
  await local.readmitIndividual({ individualId: person.id, siteId: birch.id, note: "Back from the hospital" });
  const readmit = store.db.audit.find((row) => row.action === "individual.readmitted" && row.targetId === person.id)!;
  assert.ok(readmit);
  assert.ok(!ids(await local.searchActivity(admin, `${name} birch`)).includes(readmit.id),
    "a name search that also names the house still leaves it out");
  assert.ok(ids(await local.searchActivity(admin, "readmitted birch")).includes(readmit.id), "a generic search finds it");

  // Discharge again: house staff can no longer open the person, but an HR
  // reader of the full feed gets the same result set as the administrator.
  await local.dischargeIndividual({ individualId: person.id, reasonKey: "chose_to_leave", note: "" });
  const hrMember = store.db.memberships.find((m) => m.agencyId === admin.agencyId && (m.roleKey ?? m.role) === "hr");
  if (hrMember) {
    const username = store.db.profiles.find((p) => p.id === hrMember.userId)!.username;
    await local.signOut();
    const hr = await local.signIn(login(username));
    const hrHits = await local.searchActivity(hr, name);
    assert.ok(!hrHits.some((row) => row.text.startsWith("individual ")),
      "HR's name search leaves out every withheld entry about the person");
  }
});

/* ------------------------------------------------------------------ */
/* T536: history after re-admission                                    */
/* ------------------------------------------------------------------ */

test("T536: after re-admission the discharge history stays readable — for archive readers only", async () => {
  // A person from the house manager's house, re-admitted to the same house
  // (the discharge freed the seat), so the house manager reads them again.
  const { local, store, admin, person } = await dischargedLookalike(DEMO_HM_USERNAME);
  const hmApi = new LocalApi(store);
  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await local.readmitIndividual({ individualId: person.id, siteId: person.siteId, note: "Returned after a short stay" });

  const history = await local.listDischargeHistory(person.id);
  // Both rows; order is by save time, which can tie within one millisecond here.
  assert.deepEqual(history.map((row) => row.kind).sort(), ["discharged", "readmitted"]);
  const discharge = history.find((row) => row.kind === "discharged")!;
  assert.equal(discharge.reasonLabel, "Moved to another provider");
  assert.equal(discharge.note, "Moved near family");
  assert.ok(discharge.siteName, "the house it happened at");
  assert.equal(discharge.actedByName, admin.fullName, "who did it");
  assert.equal(history.find((row) => row.kind === "readmitted")!.note, "Returned after a short stay");

  // House staff read the active chart again but not the discharge notes.
  const hmAgain = await hmApi.signIn(login(DEMO_HM_USERNAME));
  assert.ok((await hmApi.loadWorkspace(hmAgain)).individuals.some((row) => row.id === person.id),
    "the house manager reads the re-admitted person");
  assert.deepEqual(await hmApi.listDischargeHistory(person.id), [], "but not the discharge history");
});

/* ------------------------------------------------------------------ */
/* Hosted                                                              */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;
const AGENCY = "agency-1";
const ADMIN = "user-admin";

function hostedSession(): SessionUser {
  return {
    userId: ADMIN, email: "a@example.invalid", username: "admin", fullName: "Sample Admin", jobTitle: "Admin",
    role: "administrator", roleKey: "administrator", agencyId: AGENCY, agencyName: "Sample Agency", agencyCode: "SA",
    siteId: null, mustChangePassword: false, expiresOn: null, permissions: { "audit.read": true },
    platformAdmin: false, agencyStatus: "active",
  } as unknown as SessionUser;
}

function row(id: string, minute: number, action: string, detail: string, metadata: Row = {}): Row {
  return {
    id, agency_id: AGENCY, actor_id: ADMIN, action, detail, target_type: "individual", target_id: "person-1", metadata,
    created_at: new Date(Date.parse("2026-12-19T19:00:00Z") + minute * 60_000).toISOString(),
  };
}

const ROWS: Row[] = [
  row("created", 1, "individual.created", "Sample Annex Individual added at Sample Annex"),
  row("moved", 2, "individual.transferred", "Sample Admin moved a person from Sample House to Sample Annex. Reason: closer to work"),
  row("discharged", 3, "individual.discharged", "Sample Admin discharged a person from Sample Annex. Reason: Other reason"),
  row("assign", 4, "staff_assignment.removed", "Sample Admin turned off one person at house Sample Annex for a staff member.",
    { individual_id: "person-1" }),
  row("house-assign", 5, "staff_assignment.removed", "Sample Admin turned off Sample Annex for a staff member.", { site_id: "h1" }),
];

const likeRe = (p: string) =>
  new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/\*/g, ".*").replace(/_/g, ".")}$`, "i");

/** A fake PostgREST client: audit_events filters + the name-check RPC. */
function fakeClient(rows: Row[], namesPerson: boolean | "error", calls: string[]) {
  return {
    rpc: (fn: string, args: Row) => {
      calls.push(`rpc(${fn},${JSON.stringify(args)})`);
      return Promise.resolve(
        namesPerson === "error" ? { data: null, error: { message: "boom" } } : { data: namesPerson, error: null },
      );
    },
    from: (table: string) => {
      if (table === "individuals") {
        // Name lookup for person-level assignment entries: this viewer reads nobody.
        const none: Record<string, unknown> = { select: () => none, in: () => Promise.resolve({ data: [], error: null }) };
        return none;
      }
      assert.equal(table, "audit_events");
      let out = [...rows];
      let limit: number | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, v: unknown) => { out = out.filter((r) => r[col] === v); return b; },
        in: (col: string, vs: unknown[]) => { out = out.filter((r) => vs.includes(r[col])); return b; },
        not: (col: string, op: string, list: string) => {
          calls.push(`not(${col},${op},${list})`);
          assert.equal(op, "in");
          const values = list.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, ""));
          out = out.filter((r) => !values.includes(String(r[col])));
          return b;
        },
        or: (expr: string) => {
          calls.push(`or(${expr})`);
          const clauses = expr.split(",").map((c) => {
            if (c === "metadata->>individual_id.is.null") {
              return (r: Row) => !(r.metadata as Row | undefined)?.individual_id;
            }
            const [col, ...rest] = c.split(".");
            const negate = rest[0] === "not";
            const op = negate ? rest[1] : rest[0];
            const pattern = rest.slice(negate ? 2 : 1).join(".");
            assert.ok(op === "ilike" || op === "like", `operator ${op}`);
            const re = likeRe(pattern);
            return (r: Row) => re.test(String(r[col] ?? "")) !== negate;
          });
          out = out.filter((r) => clauses.some((match) => match(r)));
          return b;
        },
        order: () => b,
        limit: (n: number) => { limit = n; return b; },
        then: (resolve: (v: unknown) => void) => {
          const sorted = [...out].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
          resolve({ data: limit === null ? sorted : sorted.slice(0, limit), error: null });
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

test("T535: hosted — a name search asks the database, then leaves withheld entries out of the same query", async () => {
  const calls: string[] = [];
  const api = new HostedApi(fakeClient(ROWS, true, calls));
  const hits = await api.searchActivity(hostedSession(), "Sample Annex Individual");
  assert.deepEqual(ids(hits), ["created"], "only the entry that names the person openly");
  assert.ok(calls.some((c) => c.startsWith('rpc(activity_search_names_person,{"p_agency_id":"agency-1","p_terms":["sample","annex","individual"]}')));
  assert.ok(calls.includes('not(action,in,("individual.discharged","individual.readmitted","individual.transferred"))'));
  assert.ok(calls.includes("or(action.not.like.staff_assignment.*,metadata->>individual_id.is.null)"));
});

test("T535: hosted — a generic search keeps the entries; a failed name check fails closed", async () => {
  const generic: string[] = [];
  const api = new HostedApi(fakeClient(ROWS, false, generic));
  assert.deepEqual(ids(await api.searchActivity(hostedSession(), "Sample Annex")).sort(),
    ["assign", "created", "discharged", "house-assign", "moved"]);
  assert.ok(!generic.some((c) => c.startsWith("not(")), "no exclusion when the words name nobody");

  const latest: string[] = [];
  await new HostedApi(fakeClient(ROWS, true, latest)).listActivity(hostedSession());
  assert.ok(!latest.some((c) => c.startsWith("rpc(")), "the latest list (no search) never asks");

  const failed = new HostedApi(fakeClient(ROWS, "error", []));
  const hits = await failed.searchActivity(hostedSession(), "Sample Annex");
  assert.deepEqual(ids(hits).sort(), ["created", "house-assign"], "the check failed, so withheld entries stay out");
});
