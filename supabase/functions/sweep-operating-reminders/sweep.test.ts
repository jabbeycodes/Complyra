/**
 * sweep-operating-reminders timing. The cron call gives the function a fixed
 * time to answer; each database request is a network round trip, so requests
 * that do not depend on each other must not wait for each other.
 * Stubbed client only: no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sweepAgency, sweepAgencies, type SweepClient } from "./sweep.ts";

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
