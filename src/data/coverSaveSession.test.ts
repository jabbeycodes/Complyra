/**
 * T524 / T525 (PM retest 2026-12-19).
 *
 * T524: cover-page saves "reverted" with no message. Two sessions were editing
 * the same Individual at once, and every save wrote the WHOLE form from the
 * screen it was opened on, so the later save silently put the earlier one's
 * fields back. The UI also showed the old workspace copy straight after a
 * save. Now only changed fields are written, a newer change to the same field
 * is refused with a plain message, the write is a compare-and-set on
 * updated_at, and the result is read back before the save says "saved".
 *
 * T525: a sign-out on one device (or the inactivity logoff) used the
 * supabase-js default GLOBAL scope, revoking the account's session on every
 * other device, which then dropped to the sign-in screen right after a save.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { CoverSaveConflictError, coverConflicts, coverPatch, emptyProfile, normalizeProfile } from "./planStack";
import type { IndividualRecord } from "./types";

const PERSON_ROW = {
  id: "ind-1",
  agency_id: "agency-1",
  site_id: "site-1",
  full_name: "Test Person",
  date_of_birth: "1990-01-01",
};
const person = { id: "ind-1", agencyId: "agency-1", siteId: "site-1", fullName: "Test Person", dateOfBirth: "1990-01-01" } as IndividualRecord;

interface Op {
  table: string;
  kind: string;
  payload?: unknown;
  filters: [string, unknown][];
  options?: unknown;
}

type Handler = (op: Op) => { data: unknown; error: unknown };

function fakeClient(handle: Handler, auth: { getUser?: () => Promise<unknown> } = {}) {
  const ops: Op[] = [];
  const signOutCalls: unknown[] = [];
  const from = (table: string) => {
    const op: Op = { table, kind: "select", filters: [] };
    const builder: Record<string, unknown> = {};
    const finish = () => {
      ops.push(op);
      return Promise.resolve(handle(op));
    };
    builder.select = () => builder;
    builder.update = (payload: unknown) => ((op.kind = "update"), (op.payload = payload), builder);
    builder.insert = (payload: unknown) => ((op.kind = "insert"), (op.payload = payload), builder);
    builder.upsert = (payload: unknown, options: unknown) => ((op.kind = "upsert"), (op.payload = payload), (op.options = options), builder);
    builder.eq = (column: string, value: unknown) => (op.filters.push([column, value]), builder);
    builder.order = () => builder;
    builder.limit = () => builder;
    builder.is = () => builder;
    builder.maybeSingle = finish;
    builder.single = finish;
    builder.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => finish().then(ok, bad);
    return builder;
  };
  const client = {
    auth: {
      getUser:
        auth.getUser ??
        (async () => ({ data: { user: { id: "user-1", email: "pm@example.invalid" } }, error: null })),
      signOut: async (options?: unknown) => {
        signOutCalls.push(options);
        return { error: null };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async (name: string) => {
      if (name !== "login_context") return { data: null, error: null };
      return {
        data: {
          profile: { id: "user-1", full_name: "Test manager", email: "pm@example.invalid", username: "pm" },
          membership: { agency_id: "agency-1", role: "program_manager", role_key: "program_manager", site_id: null },
          agency: { id: "agency-1", name: "Test agency", agency_code: "TEST-MO", status: "active" },
        },
        error: null,
      };
    },
    from,
    functions: { invoke: async () => ({ data: null, error: null }) },
  } as unknown as SupabaseClient;
  return { client, ops, signOutCalls };
}

/** A tiny stored profile row the fake server keeps and stamps like updated_at. */
function profileServer(initial: Record<string, unknown>) {
  let row = { profile: initial, updated_at: "2026-12-19T09:00:00.000001+00:00" };
  let tick = 1;
  return {
    get row() {
      return row;
    },
    /** Someone else's save landing (bumps updated_at). */
    otherSave(patch: Record<string, unknown>) {
      row = { profile: { ...row.profile, ...patch }, updated_at: `2026-12-19T09:0${tick++}:00.000001+00:00` };
    },
    handle(op: Op, opts: { rlsFiltersWrite?: boolean; mangle?: (p: Record<string, unknown>) => Record<string, unknown> } = {}) {
      if (op.table === "individuals" && op.kind === "select") return { data: PERSON_ROW, error: null };
      if (op.table === "individuals" && op.kind === "update") return { data: [{ id: "ind-1" }], error: null };
      if (op.table !== "individual_profiles") return { data: null, error: null };
      if (op.kind === "select") return { data: row, error: null };
      if (op.kind === "update") {
        const since = op.filters.find(([column]) => column === "updated_at")?.[1];
        if (opts.rlsFiltersWrite || since !== row.updated_at) return { data: null, error: null };
        const next = (op.payload as { profile: Record<string, unknown> }).profile;
        row = { profile: opts.mangle ? opts.mangle(next) : next, updated_at: `2026-12-19T10:0${tick++}:00.000001+00:00` };
        return { data: row, error: null };
      }
      return { data: null, error: null };
    },
  };
}

function opened(stored: Record<string, unknown>) {
  return normalizeProfile(person, { ...emptyProfile(person), ...stored });
}

test("T524: a cover save writes only the fields it changed (the rest of a stale screen is not sent back)", () => {
  const baseline = opened({ phone: "555-0100", goesBy: "Tee" });
  const edited = { ...baseline, goesBy: "T" };
  assert.deepEqual(coverPatch(edited, baseline), { goesBy: "T" });
});

test("T524: someone else's newer change to the SAME field is a conflict; to another field it is not", () => {
  const baseline = opened({ phone: "555-0100", goesBy: "Tee" });
  const stored = opened({ phone: "555-0199", goesBy: "Tee" });
  assert.deepEqual(coverConflicts(stored, baseline, { phone: "555-0123" }), ["phone"]);
  assert.deepEqual(coverConflicts(stored, baseline, { goesBy: "T" }), []);
  // Both saved the same value: nothing to refuse.
  assert.deepEqual(coverConflicts(stored, baseline, { phone: "555-0199" }), []);
});

test("T524 hosted: two editors on one Individual both keep their changes (no silent revert)", async () => {
  const server = profileServer({ phone: "555-0100", goesBy: "Tee" });
  const { client, ops } = fakeClient((op) => server.handle(op));
  const api = new HostedApi(client);
  // Editor B opened the cover before editor A saved the phone.
  const baselineB = opened(server.row.profile);
  server.otherSave({ phone: "555-0199" });
  const saved = await api.updateIndividualProfile("ind-1", { ...baselineB, goesBy: "T" }, { baseline: baselineB });
  assert.equal(server.row.profile.phone, "555-0199", "A's phone survives B's save");
  assert.equal(server.row.profile.goesBy, "T");
  assert.equal(saved.goesBy, "T", "resolves with the stored (read-back) profile");
  assert.equal(saved.phone, "555-0199");
  const update = ops.find((op) => op.table === "individual_profiles" && op.kind === "update")!;
  assert.ok(update.filters.some(([column]) => column === "updated_at"), "compare-and-set on updated_at");
});

test("T524 hosted: saving over someone else's newer change to the same field is refused plainly, nothing written", async () => {
  const server = profileServer({ phone: "555-0100" });
  const { client, ops } = fakeClient((op) => server.handle(op));
  const api = new HostedApi(client);
  const baseline = opened(server.row.profile);
  server.otherSave({ phone: "555-0199" });
  await assert.rejects(
    () => api.updateIndividualProfile("ind-1", { ...baseline, phone: "555-0123" }, { baseline }),
    (err: unknown) => err instanceof CoverSaveConflictError && /Not saved: someone else changed Phone/.test((err as Error).message),
  );
  assert.equal(server.row.profile.phone, "555-0199");
  assert.ok(!ops.some((op) => op.table === "individual_profiles" && op.kind === "update"), "no write attempted");
});

test("T524 hosted: a save that lands between our read and write is re-checked, not overwritten", async () => {
  const server = profileServer({ phone: "555-0100", goesBy: "Tee" });
  let raced = false;
  const { client } = fakeClient((op) => {
    // The other save lands right after our first read.
    if (!raced && op.table === "individual_profiles" && op.kind === "update") {
      raced = true;
      server.otherSave({ phone: "555-0199" });
    }
    return server.handle(op);
  });
  const api = new HostedApi(client);
  const baseline = opened(server.row.profile);
  await api.updateIndividualProfile("ind-1", { ...baseline, goesBy: "T" }, { baseline });
  assert.equal(server.row.profile.phone, "555-0199");
  assert.equal(server.row.profile.goesBy, "T");
});

test("T524 hosted: a write that row-level security filters to nothing is an error, never a quiet success", async () => {
  const server = profileServer({ goesBy: "Tee" });
  const { client } = fakeClient((op) => server.handle(op, { rlsFiltersWrite: true }));
  const api = new HostedApi(client);
  const baseline = opened(server.row.profile);
  await assert.rejects(
    () => api.updateIndividualProfile("ind-1", { ...baseline, goesBy: "T" }, { baseline }),
    /Not saved/,
  );
  assert.equal(server.row.profile.goesBy, "Tee");
});

test("T524 hosted: the read-back must show what was saved", async () => {
  const server = profileServer({ goesBy: "Tee" });
  const { client } = fakeClient((op) => server.handle(op, { mangle: (p) => ({ ...p, goesBy: "Tee" }) }));
  const api = new HostedApi(client);
  const baseline = opened(server.row.profile);
  await assert.rejects(
    () => api.updateIndividualProfile("ind-1", { ...baseline, goesBy: "T" }, { baseline }),
    /Not saved: Goes by did not match what is on file/,
  );
});

test("T524 hosted: a failed read of the stored cover is not mistaken for an empty one", async () => {
  const { client, ops } = fakeClient((op) => {
    if (op.table === "individuals") return { data: PERSON_ROW, error: null };
    if (op.table === "individual_profiles" && op.kind === "select") return { data: null, error: { message: "" } };
    return { data: null, error: null };
  });
  const api = new HostedApi(client);
  const baseline = opened({});
  await assert.rejects(
    () => api.updateIndividualProfile("ind-1", { ...baseline, goesBy: "T" }, { baseline }),
    /Not saved: the cover page on file could not be read/,
  );
  assert.ok(!ops.some((op) => op.kind === "insert" || op.kind === "update"));
});

test("T524 hosted: a Not-applicable save that is not on file afterwards is an error", async () => {
  const { client } = fakeClient((op) => {
    if (op.table === "individuals") return { data: PERSON_ROW, error: null };
    if (op.table === "individual_profiles" && op.kind === "select") return { data: { profile: {} }, error: null };
    // The server kept nothing (for example a trigger dropped the entry).
    if (op.table === "individual_profiles" && op.kind === "upsert") return { data: { profile: { readinessExclusions: [] } }, error: null };
    return { data: null, error: null };
  });
  const api = new HostedApi(client);
  await assert.rejects(
    () => api.setReadinessExclusion("ind-1", "health:vision", "Not applicable for this person"),
    /Not saved: the not-applicable reason is not on file/,
  );
});

test("T524 hosted: a Not-applicable save resolves once the stored row carries it", async () => {
  const { client } = fakeClient((op) => {
    if (op.table === "individuals") return { data: PERSON_ROW, error: null };
    if (op.table === "individual_profiles" && op.kind === "select") return { data: { profile: {} }, error: null };
    if (op.table === "individual_profiles" && op.kind === "upsert") return { data: { profile: (op.payload as { profile: unknown }).profile }, error: null };
    return { data: null, error: null };
  });
  const api = new HostedApi(client);
  await api.setReadinessExclusion("ind-1", "health:vision", "Not applicable for this person");
});

test("T525: signing out ends only this device's session (local scope), never the account's other sessions", async () => {
  const { client, signOutCalls } = fakeClient(() => ({ data: null, error: null }));
  const api = new HostedApi(client);
  await api.signOut();
  assert.deepEqual(signOutCalls, [{ scope: "local" }]);
});

test("T525: a dropped connection while checking the session is an error, not a sign-out", async () => {
  const transient = Object.assign(new Error("Failed to fetch"), { name: "AuthRetryableFetchError", status: 0 });
  const { client } = fakeClient(() => ({ data: null, error: null }), {
    getUser: async () => ({ data: { user: null }, error: transient }),
  });
  const api = new HostedApi(client);
  await assert.rejects(() => api.getSession(), /Your session is still open/);
});

test("T525: a definite ended session still reads as signed out", async () => {
  const ended = Object.assign(new Error("invalid JWT"), { name: "AuthApiError", status: 401 });
  const { client } = fakeClient(() => ({ data: null, error: null }), {
    getUser: async () => ({ data: { user: null }, error: ended }),
  });
  const api = new HostedApi(client);
  assert.equal(await api.getSession(), null);
});
