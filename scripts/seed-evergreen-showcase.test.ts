/** The writer's own guards: it must never touch another agency's rows or trust a stale staff list. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENCY_ID } from "../src/data/seed";
import type { ShowcaseWrite } from "../src/data/evergreenShowcase";
import { applySql, plannedIds, refuseForeignRows, seedEvergreenShowcase } from "./seed-evergreen-showcase";

const writes: ShowcaseWrite[] = [
  { table: "requirement_definitions", mode: "upsert", conflict: "id", rows: [{ id: "a", agency_id: AGENCY_ID, title: "It's due" }] },
  { table: "medications", mode: "update", conflict: "id", rows: [{ id: "b", source_order_id: "c" }] },
];
/** Answers the preflight as a database holding these rows would. */
const holding = (held: Record<string, { id: string; agency_id: string }[]>) => ({
  from: (table: string) => ({ select: () => ({ in: (_: string, ids: string[]) => ({ neq: (__: string, agency: string) => ({
    limit: async () => ({ data: (held[table] ?? []).filter((row) => ids.includes(row.id) && row.agency_id !== agency), error: null }),
  }) }) }) }),
}) as unknown as SupabaseClient;

describe("Evergreen showcase writer", () => {
  it("checks every row that carries an agency; an update is already limited to Evergreen", () => {
    assert.deepEqual([...plannedIds(writes)], [["requirement_definitions", ["a"]]]);
  });
  it("stops before writing when an id belongs to another agency", async () => {
    await assert.rejects(refuseForeignRows(holding({ requirement_definitions: [{ id: "a", agency_id: "other" }] }), writes), /requirement_definitions: row a belongs to another agency/);
    await refuseForeignRows(holding({ requirement_definitions: [{ id: "a", agency_id: AGENCY_ID }] }), writes);
  });
  it("puts the same checks inside the SQL transaction, ahead of the first write", () => {
    const sql = applySql(writes, { users: { "sarah.mitchell": "s" }, others: [] });
    const guard = sql.indexOf("belongs to another agency");
    assert.ok(guard > sql.indexOf("begin;") && guard < sql.indexOf("insert into"));
    assert.match(sql, /on-file staff are not the current Evergreen members/);
    assert.match(sql, /It''s due/);
  });
  it("will not run the staff steps on the service key", async () => {
    await assert.rejects(seedEvergreenShowcase(holding({}), "http://localhost", undefined), /SUPABASE_ANON_KEY/);
  });
});
