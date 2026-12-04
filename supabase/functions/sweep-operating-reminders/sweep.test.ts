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
  const client: SweepClient = {
    from: query,
    rpc: (name: string, args?: Record<string, unknown>) => {
      if (name !== "effective_rules") writes.push(`${name}:${String(args?.p_agency_id)}`);
      return respond({ data: name === "effective_rules" ? [] : 0, error: null });
    },
  };
  return { client, writes, notices, peak: () => peak };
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
    [30, 7].map((band) => `certificate.expiring:cert:2026-12-31:${band}`),
  );
});
