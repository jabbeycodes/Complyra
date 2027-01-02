/**
 * sweep-operating-reminders timing. The cron call gives the function a fixed
 * time to answer; each database request is a network round trip, so requests
 * that do not depend on each other must not wait for each other.
 * Stubbed client only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sweepAgency, sweepAgencies, type SweepClient } from "./sweep.ts";
import { RULE_BY_KEY } from "../../../src/data/rules.ts";

const LATENCY_MS = 100;

function stubClient(rows: Record<string, unknown[]>) {
  const writes: string[] = [];
  const notices = new Set<string>();
  let inFlight = 0;
  let peak = 0;
  const respond = async <T>(value: T): Promise<T> => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    inFlight -= 1;
    return value;
  };
  const query = (table: string) => {
    const filters: Record<string, unknown> = {};
    // deno-lint-ignore no-explicit-any
    const q: any = {
      select: () => q,
      upsert: (values: Array<{ dedupe_key: string }>, options: { onConflict: string; ignoreDuplicates: boolean }) => {
        assert.equal(table, "notifications");
        assert.equal(options.onConflict, "agency_id,dedupe_key");
        assert.equal(options.ignoreDuplicates, true);
        const prior = notices.size;
        for (const value of values) notices.add(value.dedupe_key);
        return respond({ count: notices.size - prior, error: null });
      },
      eq: (column: string, value: unknown) => ((filters[column] = value), q),
      in: () => q,
      is: () => q,
      not: () => q,
      neq: () => q,
      lt: () => q,
      gt: () => q,
      order: () => q,
      limit: () => q,
      range: () => q,
      lte: () => q,
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const data = (rows[table] ?? []).filter(
          (row) => !filters.agency_id || (row as { agency_id?: string }).agency_id === filters.agency_id,
        );
        return respond({ data, error: null }).then(ok, bad);
      },
    };
    return q;
  };
  const certificateBatches: Array<{ agencyId: string; rows: Array<Record<string, unknown>> }> = [];
  const client: SweepClient = {
    from: query,
    rpc: (name: string, args?: Record<string, unknown>) => {
      if (name !== "effective_rules") writes.push(`${name}:${String(args?.p_agency_id)}`);
      if (name === "queue_certificate_reminders") {
        // Stands in for the database function: (agency_id, dedupe_key) unique.
        const rows = args?.p_notices as Array<Record<string, unknown>>;
        certificateBatches.push({ agencyId: String(args?.p_agency_id), rows });
        const prior = notices.size;
        for (const row of rows) notices.add(String(row.dedupe_key));
        return respond({ data: notices.size - prior, error: null });
      }
      return respond({ data: name === "effective_rules" ? [] : 0, error: null });
    },
  };
  return { client, writes, notices, certificateBatches, peak: () => peak };
}

const AGENCIES = ["a1", "a2", "a3", "a4"];
const ROWS: Record<string, unknown[]> = {
  sites: AGENCIES.map((id) => ({ id: `${id}-site`, name: `${id} House`, agency_id: id })),
  individuals: AGENCIES.map((id) => ({ id: `${id}-person`, full_name: "Ellis Hart", site_id: `${id}-site`, agency_id: id })),
  memberships: AGENCIES.map((id) => ({ user_id: `${id}-hm`, role_key: "house_manager", site_id: `${id}-site`, agency_id: id })),
  medications: AGENCIES.map((id) => ({ id: `${id}-med`, name: "Sertraline", individual_id: `${id}-person`, kind: "scheduled", agency_id: id })),
};

test("four agencies sweep well inside the cron call's time limit", async () => {
  const stub = stubClient(ROWS);
  const started = Date.now();
  const queued = await sweepAgencies(stub.client, AGENCIES);
  const elapsed = Date.now() - started;
  assert.equal(queued, 0);
  // Sequentially this is ~18 round trips per agency (7 s at 100 ms each).
  assert.ok(elapsed < 1500, `took ${elapsed} ms`);
  assert.ok(stub.peak() > 1);
});

test("every agency still gets its care sweep and stale-note cleanup", async () => {
  const stub = stubClient(ROWS);
  await sweepAgencies(stub.client, AGENCIES);
  for (const id of AGENCIES) {
    assert.ok(stub.writes.includes(`sweep_care_screening:${id}`), id);
    assert.ok(stub.writes.includes(`retire_stale_missing_note_notices:${id}`), id);
  }
});

test("a failed care sweep still reports the failure", async () => {
  const stub = stubClient(ROWS);
  const rpc = stub.client.rpc;
  stub.client.rpc = (name, args) =>
    name === "sweep_care_screening" && args?.p_agency_id === "a3"
      ? Promise.resolve({ data: null, error: { message: "boom" } })
      : rpc(name, args);
  assert.equal(await sweepAgencies(stub.client, AGENCIES), null);
});

test("an expiry sweep delivers one notice per recipient and band across reruns", async () => {
  const agency_id = "a1";
  const stub = stubClient({
    ...ROWS,
    staff_certificates: [{ id: "cert", agency_id, user_id: "a1-hm", cert_name: "CPR", expires_on: "2026-12-31" }],
    medication_orders: [{
      id: "order", agency_id, individual_id: "a1-person", medication_name: "Example medication",
      status: "active", end_review_date: "2026-12-31",
    }],
  });
  for (const date of ["2026-12-04", "2026-12-20", "2026-12-26"]) {
    await sweepAgency(stub.client, agency_id, new Date(`${date}T18:00:00Z`));
    assert.equal(await sweepAgency(stub.client, agency_id, new Date(`${date}T18:00:00Z`)), 0);
  }
  assert.deepEqual(
    [...stub.notices].filter((key) => key.startsWith("med.order_expiring:nurse:")),
    [30, 14, 7].map((band) => `med.order_expiring:nurse:order:2026-12-31:${band}`),
  );
  assert.deepEqual(
    [...stub.notices].filter((key) => key.startsWith("certificate.expiring:")),
    [30, 7].flatMap((band) => [
      `certificate.expiring:cert:2026-12-31:${band}`,
      `certificate.expiring:hr:cert:2026-12-31:${band}`,
      `certificate.expiring:administrator:cert:2026-12-31:${band}`,
    ]),
  );
});

const CERT_ROWS: Record<string, unknown[]> = {
  ...ROWS,
  memberships: [
    ...ROWS.memberships,
    { user_id: "a1-dsp", role_key: "dsp", site_id: "a1-site", agency_id: "a1" },
    { user_id: "a2-dsp", role_key: "dsp", site_id: "a2-site", agency_id: "a2" },
    { user_id: "a1-left", role_key: "dsp", site_id: "a1-site", agency_id: "a1", expires_on: "2020-01-01" },
  ],
  profiles: [
    { id: "a1-dsp", full_name: "Pat Example" },
    { id: "a2-dsp", full_name: "Sam Sample" },
  ],
  staff_certificates: [
    { id: "a1-cpr", agency_id: "a1", user_id: "a1-dsp", cert_name: "CPR", expires_on: "2026-12-31" },
    { id: "a1-old", agency_id: "a1", user_id: "a1-left", cert_name: "CPR", expires_on: "2026-12-31" },
    { id: "a2-cpr", agency_id: "a2", user_id: "a2-dsp", cert_name: "CPR", expires_on: "2026-12-20" },
  ],
};

test("a certificate 19 days from expiry reaches the holder, HR and the Administrator", async () => {
  const stub = stubClient(CERT_ROWS);
  const queued = await sweepAgency(stub.client, "a1", new Date("2026-12-12T18:00:00Z"));
  assert.equal(queued, 3);
  const rows = stub.certificateBatches.flatMap((batch) => batch.rows);
  assert.deepEqual(rows.map((row) => [row.user_id, row.role_key ?? null]), [
    ["a1-dsp", null], [null, "hr"], [null, "administrator"],
  ]);
  assert.match(String(rows[1].body), /^Pat Example's CPR expires on December 31, 2026\./);
});

test("a certificate sweep never crosses agencies", async () => {
  const stub = stubClient(CERT_ROWS);
  await sweepAgencies(stub.client, ["a1", "a2"]);
  for (const batch of stub.certificateBatches) {
    for (const row of batch.rows) {
      assert.equal(row.agency_id, batch.agencyId, "every notice is sent under its own agency");
      assert.ok(String(row.entity_id).startsWith(`${batch.agencyId}-`), "and is about that agency's certificate");
    }
  }
  assert.deepEqual(stub.certificateBatches.map((batch) => batch.agencyId).sort(), ["a1", "a2"]);
  const a2 = stub.certificateBatches.find((batch) => batch.agencyId === "a2")!;
  assert.ok(a2.rows.every((row) => !String(row.body).includes("Pat Example")));
});

test("certificates of people who have left the agency send nothing", async () => {
  const stub = stubClient(CERT_ROWS);
  await sweepAgency(stub.client, "a1", new Date("2026-12-12T18:00:00Z"));
  assert.ok([...stub.notices].every((key) => !key.includes("a1-old")));
});

test("a failed certificate delivery is reported, not swallowed", async () => {
  const stub = stubClient(CERT_ROWS);
  const rpc = stub.client.rpc;
  stub.client.rpc = (name, args) =>
    name === "queue_certificate_reminders"
      ? Promise.resolve({ data: null, error: { message: "boom" } })
      : rpc(name, args);
  await assert.rejects(sweepAgency(stub.client, "a1", new Date("2026-12-12T18:00:00Z")));
  assert.equal(await sweepAgencies(stub.client, ["a1"]), null);
});

/**
 * A home with every kind of care notice open at once: an unmarked dose, a
 * missing note and an open PRN follow-up, for several recipients.
 */
const CARE_NOW = new Date("2026-12-12T20:00:00Z");
const CARE_ROWS: Record<string, unknown[]> = {
  sites: [{ id: "a1-site", name: "a1 House", agency_id: "a1" }],
  site_facts: [{ site_id: "a1-site", facts: { staffed24h: true }, agency_id: "a1" }],
  individuals: ["p1", "p2"].map((id) => ({ id, full_name: `Person ${id}`, site_id: "a1-site", agency_id: "a1" })),
  memberships: [
    { user_id: "hm", role_key: "house_manager", site_id: "a1-site", agency_id: "a1" },
    { user_id: "dsp", role_key: "dsp", site_id: "a1-site", agency_id: "a1" },
    { user_id: "nurse", role_key: "nurse", site_id: null, agency_id: "a1" },
  ],
  profiles: ["hm", "dsp", "nurse"].map((id) => ({ id, full_name: `Staff ${id}` })),
  medications: [
    { id: "daily", name: "Sertraline", individual_id: "p1", kind: "scheduled", agency_id: "a1" },
    { id: "prn", name: "Ibuprofen", individual_id: "p2", kind: "prn", agency_id: "a1" },
  ],
  med_inventory: [{ medication_id: "daily", dose_times: ["08:00"], agency_id: "a1" }],
  audit_events: [{ action: "medication.prn", target_id: "prn", actor_id: "dsp", created_at: "2026-12-12T12:00:00Z", agency_id: "a1" }],
};

type StoredNotice = Record<string, unknown> & { dedupe_key: string };

/** A notifications table, unique on dedupe_key, that both write paths fill. */
function careClient(rejectRow: (row: StoredNotice) => boolean = () => false, alreadyStored: StoredNotice[] = []) {
  const { client } = stubClient(CARE_ROWS);
  const stored = new Map(alreadyStored.map((row) => [row.dedupe_key, row]));
  const requests: string[] = [];
  const insert = (rows: StoredNotice[]) => {
    // One statement: a bad row refuses all of it.
    if (rows.some(rejectRow)) return { data: null, count: null, error: { message: "refused" } };
    const fresh = rows.filter((row, i) =>
      !stored.has(row.dedupe_key) && rows.findIndex((r) => r.dedupe_key === row.dedupe_key) === i);
    for (const row of fresh) stored.set(row.dedupe_key, row);
    return { data: fresh.length, count: fresh.length, error: null };
  };
  const sweepClient: SweepClient = {
    from: (table) => {
      const q = client.from(table);
      q.upsert = async (rows: StoredNotice[], options: Record<string, unknown>) => {
        requests.push("insert");
        assert.deepEqual(options, { onConflict: "agency_id,dedupe_key", ignoreDuplicates: true, count: "exact" });
        // read_at starts empty on every new row, whichever path wrote it.
        return insert(rows.map(({ read_at, ...row }) => (assert.equal(read_at, null), row as StoredNotice)));
      };
      return q;
    },
    rpc: (name, args = {}) => {
      if (name !== "effective_rules") requests.push(name);
      if (name !== "queue_system_notice") return client.rpc(name, args);
      // queue_system_notice, as the database defines it.
      return Promise.resolve(insert([{
        agency_id: args.p_agency_id, user_id: args.p_user_id, role_key: args.p_role_key,
        type: args.p_type, title: args.p_title, body: args.p_body, deep_link: args.p_deep_link,
        entity_type: args.p_type === "documentation.missing_note" ? "shift_note" : "medication",
        entity_id: args.p_entity_id, dedupe_key: String(args.p_dedupe_key),
      }]));
    },
  };
  return { client: sweepClient, stored, requests };
}
const noticeWrites = (requests: string[]) =>
  requests.filter((name) => name === "insert" || name === "queue_system_notice");

test("care notices go out in one request per agency, before the reminders are re-armed", async () => {
  const care = careClient();
  const queued = await sweepAgency(care.client, "a1", CARE_NOW);
  assert.deepEqual([...new Set([...care.stored.values()].map((row) => row.type))].sort(),
    ["documentation.missing_note", "med.prn_repeat", "med.unrecorded"]);
  assert.ok(care.stored.size > 3);
  assert.equal(queued, care.stored.size);
  assert.deepEqual(noticeWrites(care.requests), ["insert"]);
  const sent = care.requests.indexOf("insert");
  for (const name of ["rearm_unmarked_dose_notices", "rearm_prn_repeat_notices", "retire_stale_missing_note_notices"]) {
    assert.ok(care.requests.indexOf(name) > sent, name);
  }
});

test("a rerun stores nothing new and still costs one request", async () => {
  const first = careClient();
  await sweepAgency(first.client, "a1", CARE_NOW);
  const rerun = careClient(undefined, [...first.stored.values()]);
  assert.equal(await sweepAgency(rerun.client, "a1", CARE_NOW), 0);
  assert.deepEqual(noticeWrites(rerun.requests), ["insert"]);
  assert.deepEqual([...rerun.stored], [...first.stored]);
});

test("one refused notice never costs the others theirs", async () => {
  const all = careClient();
  await sweepAgency(all.client, "a1", CARE_NOW);
  const care = careClient((row) => row.user_id === "nurse");
  const queued = await sweepAgency(care.client, "a1", CARE_NOW);
  const expected = [...all.stored.values()].filter((row) => row.user_id !== "nurse");
  assert.ok(expected.length > 0 && expected.length < all.stored.size);
  // The one-at-a-time rows match the batched rows column for column.
  assert.deepEqual([...care.stored.values()], expected);
  assert.equal(queued, expected.length);
});

test("an agency with no open care notices sends no notice request", async () => {
  const stub = stubClient(ROWS);
  await sweepAgency(stub.client, "a1", CARE_NOW);
  assert.equal(stub.notices.size, 0);
  assert.ok(!stub.writes.some((name) => name.startsWith("queue_system_notice")));
});

/**
 * The job runs every 5 minutes for every agency, so what an agency costs when
 * it has nothing to remind anyone about is paid 288 times a day. This client
 * applies agency filters and row ranges as the database does, caps a page at
 * 1,000 rows, and records each request with the agencies it asked about.
 */
const SHARED_TABLES = ["sites", "memberships", "individuals", "staff_certificates", "medication_orders"];

function countingClient(rows: Record<string, Array<Record<string, unknown>>>, fails: (table: string, agencies: string[]) => boolean = () => false) {
  const requests: Array<{ name: string; agencies: string[] }> = [];
  const expiryLimits: string[] = [];
  const stored = new Map<string, Record<string, unknown>>();
  const store = (values: Array<Record<string, unknown>>) => {
    const before = stored.size;
    for (const row of values) if (!stored.has(String(row.dedupe_key))) stored.set(String(row.dedupe_key), row);
    return stored.size - before;
  };
  const client: SweepClient = {
    from: (table) => {
      let agencies: string[] = [];
      let wanted: unknown[] | null = null;
      let span = [0, 999];
      let orderedBy = "";
      // deno-lint-ignore no-explicit-any
      const q: any = {
        eq: (column: string, value: unknown) => (column === "agency_id" && (agencies = [String(value)]), q),
        in: (column: string, values: unknown[]) => {
          if (column === "agency_id") agencies = values.map(String);
          if (column === "id") wanted = values;
          return q;
        },
        lte: (column: string, value: string) => (assert.equal(column, "expires_on"), expiryLimits.push(value), q),
        order: (column: string) => ((orderedBy = column), q),
        range: (from: number, to: number) => {
          assert.equal(orderedBy, "id", "pages need a fixed order, or rows can be missed");
          span = [from, Math.min(to, from + 999)];
          return q;
        },
        upsert: async (values: Array<Record<string, unknown>>) => {
          requests.push({ name: "notifications", agencies: [...new Set(values.map((row) => String(row.agency_id)))] });
          return { count: store(values), error: null };
        },
        then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
          requests.push({ name: table, agencies });
          const data = (rows[table] ?? []).filter((row) =>
            (!agencies.length || agencies.includes(String(row.agency_id))) && (!wanted || wanted.includes(row.id)));
          return Promise.resolve(fails(table, agencies)
            ? { data: null, error: { message: "boom" } }
            : { data: data.slice(span[0], span[1] + 1), error: null }).then(ok, bad);
        },
      };
      for (const name of ["select", "is", "not", "neq", "lt", "gt", "limit"]) q[name] = () => q;
      return q;
    },
    rpc: async (name, args = {}) => {
      requests.push({ name, agencies: [String(args.p_agency_id)] });
      if (name === "queue_certificate_reminders") return { data: store(args.p_notices as Array<Record<string, unknown>>), error: null };
      return { data: name === "effective_rules" ? [] : 0, error: null };
    },
  };
  const named = (name: string) => requests.filter((request) => request.name === name);
  return { client, requests, stored, named, expiryLimits };
}

const EMPTY = ["e1", "e2", "e3", "e4", "e5", "e6", "e7"];

test("agencies with no homes, people or expiry dates add no requests", async () => {
  const busy = countingClient(ROWS as Record<string, Array<Record<string, unknown>>>);
  assert.equal(await sweepAgencies(busy.client, AGENCIES), 0);
  const withEmpty = countingClient(ROWS as Record<string, Array<Record<string, unknown>>>);
  assert.equal(await sweepAgencies(withEmpty.client, [...AGENCIES, ...EMPTY]), 0);
  assert.equal(withEmpty.requests.length, busy.requests.length);
});

test("the tables every agency needs are read once per run, not once per agency", async () => {
  const sweep = countingClient(ROWS as Record<string, Array<Record<string, unknown>>>);
  await sweepAgencies(sweep.client, [...AGENCIES, ...EMPTY]);
  for (const table of SHARED_TABLES) assert.equal(sweep.named(table).length, 1, table);
});

test("an agency with no homes still gets its certificate reminders", async () => {
  const sweep = countingClient({
    memberships: [{ id: "m", agency_id: "office", user_id: "pat", role_key: "hr", site_id: null }],
    staff_certificates: [{ id: "cpr", agency_id: "office", user_id: "pat", cert_name: "CPR", expires_on: "2020-01-31" }],
    profiles: [{ id: "pat", full_name: "Pat Example" }],
  });
  assert.equal(await sweepAgencies(sweep.client, ["office", ...EMPTY]), 3);
  assert.ok([...sweep.stored.values()].every((row) => row.agency_id === "office"));
});

test("an agency with people but no homes still gets its care sweep", async () => {
  const sweep = countingClient({ individuals: [{ id: "p", agency_id: "new", full_name: "Person p", site_id: null }] });
  await sweepAgencies(sweep.client, ["new", ...EMPTY]);
  assert.deepEqual(sweep.named("sweep_care_screening").map((request) => request.agencies), [["new"]]);
});

test("rows past the first 1,000 are read, and stay with their own agency", async () => {
  const members = (agency: string, count: number) => Array.from({ length: count }, (_, i) =>
    ({ id: `${agency}-m${i}`, agency_id: agency, user_id: `${agency}-u${i}`, role_key: "dsp", site_id: null }));
  const sweep = countingClient({
    memberships: [...members("big", 1400), ...members("late", 1)],
    staff_certificates: [{ id: "cpr", agency_id: "late", user_id: "late-u0", cert_name: "CPR", expires_on: "2020-01-31" }],
    profiles: [{ id: "late-u0", full_name: "Pat Example" }],
  });
  assert.equal(await sweepAgencies(sweep.client, ["big", "late"]), 3);
  assert.equal(sweep.named("memberships").length, 2);
  assert.ok([...sweep.stored.values()].every((row) => row.agency_id === "late"));
});

test("if a shared read fails, each agency is read alone and only the broken one fails", async () => {
  const sweep = countingClient(CERT_ROWS as Record<string, Array<Record<string, unknown>>>, (table, agencies) =>
    table === "staff_certificates" && agencies.includes("a3"));
  assert.equal(await sweepAgencies(sweep.client, AGENCIES), null, "the failure is still reported");
  assert.deepEqual(new Set([...sweep.stored.values()].map((row) => row.agency_id)), new Set(["a1", "a2"]));
  assert.equal(sweep.named("sweep_care_screening").length, AGENCIES.length);
});

test("certificates are read as far ahead as the longest lead time an agency can set, and no further", async () => {
  const rule = RULE_BY_KEY.get("expirations.certification_reminder_days");
  const sweep = countingClient(CERT_ROWS as Record<string, Array<Record<string, unknown>>>);
  await sweepAgency(sweep.client, "a1", new Date("2026-12-12T18:00:00Z"));
  const daysAhead = (Date.parse(sweep.expiryLimits[0]) - Date.parse("2026-12-12")) / 86_400_000;
  assert.equal(daysAhead, Number(rule?.max) + 1);
});
