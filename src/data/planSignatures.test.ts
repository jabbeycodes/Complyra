/**
 * T742 (partner retest of #555, 2026-12-23): one plan, one signature count.
 * The chart counted the plan item's own signatures while Acknowledgments
 * counted the sheet's, so signing in one place left the other behind.
 * Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { planForReadiness } from "./planStaff";
import { countSignatures, planSheetCount, planSignatureLine, withSheetCounts } from "./planSignatures";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const PASSWORD = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

test("the four states read the same way", () => {
  const line = (signed: number, asked: number) =>
    planSignatureLine(countSignatures(Array.from({ length: asked }, (_, i) => ({ signedAt: i < signed ? "2026-12-01" : null }))));
  assert.equal(line(0, 0), "No staff have been asked to sign it yet");
  assert.equal(line(0, 4), "0 of 4 staff asked to sign have signed");
  assert.equal(line(1, 4), "1 of 4 staff asked to sign has signed");
  assert.equal(line(4, 4), "4 of 4 staff asked to sign have signed");
});

test("the sheet answers for the PCSP; the plan item's own rows only when there is no sheet", () => {
  const sources = {
    packets: [{ id: "k1", documentVersionId: "v1" }, { id: "k2", documentVersionId: "v2" }],
    rows: [{ packetId: "k1", signedAt: "2026-12-01" }, { packetId: "k1", signedAt: null }, { packetId: "k1", signedAt: null }],
  };
  assert.deepEqual(planSheetCount("v1", sources), { signedCount: 1, assignedCount: 3 });
  assert.deepEqual(planSheetCount("v2", sources), { signedCount: 0, assignedCount: 0 }, "a sheet with nobody on it still answers");
  assert.equal(planSheetCount("v3", sources), null);
  const view = (kind: string, documentVersionId: string | null) =>
    withSheetCounts({ item: { kind, documentVersionId }, signedCount: 7, assignedCount: 9 }, sources);
  assert.equal(view("pcsp", "v1").assignedCount, 3);
  assert.equal(view("pcsp", "v3").assignedCount, 9);
  assert.equal(view("pcsp", null).assignedCount, 9);
  assert.equal(view("protocol", "v1").assignedCount, 9, "a protocol has its own signatures");
});

async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const as = (username: string) => api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  await as(DEMO_ADMIN_USERNAME);
  const person = s.db.individuals.find((row) => row.fullName === "Ellis Hart")!;
  const packet = s.db.packets.find((row) => row.individualId === person.id && row.status === "open")!;
  const item = s.db.obligations.find((row) => row.individualId === person.id && row.kind === "pcsp")!;
  /** The line each surface shows for this plan, as an administrator. */
  const lines = async () => {
    await as(DEMO_ADMIN_USERNAME);
    const workspace = await api.loadWorkspace((await api.getSession())!);
    const stack = workspace.planStacks.find((row) => row.individualId === person.id)!;
    return {
      chart: planSignatureLine(stack.carePlan!),
      assignedDocuments: planSignatureLine(stack.required.find((view) => view.item.id === item.id)!),
      sheet: planSignatureLine(countSignatures(workspace.packets.find((row) => row.packet.id === packet.id)!.rows)),
      readiness: planSignatureLine(planForReadiness(workspace, person.id).count),
    };
  };
  const same = async (expected: string) =>
    assert.deepEqual(await lines(), { chart: expected, assignedDocuments: expected, sheet: expected, readiness: expected });
  const username = (userId: string) => s.db.profiles.find((row) => row.id === userId)!.username;
  return { s, api, as, person, packet, item, same, username };
}

test("chart, assigned documents, sheet and readiness agree through every state and both ways of signing", async (t) => {
  // Before the seeded plan ends on 2027-01-14 and closes for signature.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T20:30:00Z") });
  const { s, api, as, packet, item, same, username } = await setup();
  const onSheet = () => s.db.rows.filter((row) => row.packetId === packet.id);
  await same("1 of 4 staff asked to sign has signed");

  // Signed on the sheet: the chart used to stay at 1.
  const first = onSheet().find((row) => !row.signedAt)!;
  await as(username(first.userId));
  await api.markOpened(first.id);
  await api.signRow(first.id, "Test Staff", "mark");
  await same("2 of 4 staff asked to sign have signed");

  // Signed on the chart: the sheet used to stay behind.
  const mine = s.db.obligationSignatures.find(
    (row) => row.obligationId === item.id && !row.signedAt && row.userId !== first.userId,
  )!;
  await as(username(mine.userId));
  await api.markObligationOpened(mine.id);
  await api.signObligation(mine.id, "Test Staff Two", "mark-two");
  const filed = onSheet().find((row) => row.userId === mine.userId)!;
  assert.equal(filed.signatureName, "Test Staff Two");
  assert.equal(filed.signatureMark, "mark-two");
  assert.equal(filed.signedAt, mine.signedAt);
  assert.ok(filed.openedAt);
  await same("3 of 4 staff asked to sign have signed");

  // A one-off signer is asked on the sheet only.
  const extra = s.db.profiles.find((row) => !onSheet().some((entry) => entry.userId === row.id))!;
  await api.addPacketSigner(packet.id, extra.id, "Covering this week");
  await same("3 of 5 staff asked to sign have signed");

  for (const row of onSheet()) row.signedAt ??= "2026-12-20T15:00:00Z";
  await same("5 of 5 staff asked to sign have signed");
  for (const row of onSheet()) row.signedAt = null;
  await same("0 of 5 staff asked to sign have signed");
  s.db.rows = s.db.rows.filter((row) => row.packetId !== packet.id);
  await same("No staff have been asked to sign it yet");
});

test("signing on the chart never touches a closed sheet, a signed row or another document's sheet", async (t) => {
  // Before the seeded plan ends on 2027-01-14 and closes for signature.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T20:30:00Z") });
  for (const change of ["closed", "signed", "protocol"] as const) {
    const { s, api, as, person, packet, item, username } = await setup();
    const target = change === "protocol"
      ? s.db.obligations.find((row) => row.individualId === person.id && row.kind === "protocol")!
      : item;
    const mine = s.db.obligationSignatures.find((row) => row.obligationId === target.id && !row.signedAt
      && s.db.rows.some((entry) => entry.packetId === packet.id && entry.userId === row.userId && !entry.signedAt))!;
    const row = s.db.rows.find((entry) => entry.packetId === packet.id && entry.userId === mine.userId)!;
    if (change === "closed") packet.status = "archived";
    if (change === "signed") Object.assign(row, { signedAt: "2026-11-01T12:00:00Z", signatureName: "Earlier", signatureMark: "old" });
    const before = structuredClone(row);
    await as(username(mine.userId));
    await api.markObligationOpened(mine.id);
    await api.signObligation(mine.id, "Test Staff", "mark");
    assert.deepEqual(row, before, change);
  }
});

/** A PostgREST stand-in: filters by eq/is, applies updates, and can refuse one table. */
function hostedWith(tables: Record<string, Record<string, unknown>[]>, refuse?: string) {
  const from = (name: string) => {
    let rows = tables[name] ?? [];
    let patch: Record<string, unknown> | null = null;
    const run = () => {
      if (patch && name === refuse) return { data: null, error: { message: "refused" } };
      if (patch) rows.forEach((row) => Object.assign(row, patch));
      return { data: rows, error: null };
    };
    const query: Record<string, unknown> = {
      select: () => query,
      update: (next: Record<string, unknown>) => ((patch = next), query),
      eq: (key: string, value: unknown) => ((rows = rows.filter((row) => row[key] === value)), query),
      is: (key: string, value: unknown) => ((rows = rows.filter((row) => (row[key] ?? null) === value)), query),
      in: (key: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[key]))), query),
      single: async () => ({ data: run().data?.[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (done: (value: unknown) => unknown) => Promise.resolve(run()).then(done),
    };
    return query;
  };
  const api = Object.create(HostedApi.prototype) as HostedApi & Record<string, unknown>;
  Object.assign(api, {
    client: { from },
    requireSession: async () => ({ userId: "u1", agencyId: "a1", fullName: "Test Staff" }),
    requirePermission: () => undefined,
    loadOperatingRules: async () => ({ delegationsExpire: false }),
    audit: async () => undefined,
  });
  return api;
}
const hostedTables = () => ({
  obligation_signatures: [{ id: "s1", obligation_id: "o1", user_id: "u1", opened_at: "2026-12-20T10:00:00Z", signed_at: null }],
  obligations: [{ id: "o1", agency_id: "a1", individual_id: "p1", kind: "pcsp", mode: "required", enabled: true, title: "PCSP", document_version_id: "v1", expires_on: null, shift_periods: [] }],
  acknowledgment_packets: [
    { id: "k1", document_version_id: "v1", status: "open" },
    { id: "k0", document_version_id: "v0", status: "open" },
  ],
  acknowledgment_rows: [
    { id: "r1", packet_id: "k1", user_id: "u1", opened_at: null, signed_at: null },
    { id: "r2", packet_id: "k1", user_id: "u2", opened_at: null, signed_at: null },
    { id: "r3", packet_id: "k0", user_id: "u1", opened_at: null, signed_at: null },
  ] as Record<string, unknown>[],
});

test("hosted: signing the PCSP on the chart signs only that person's row on that plan's open sheet", async () => {
  const tables = hostedTables();
  await hostedWith(tables).signObligation("s1", "Test Staff", "mark");
  const [mine, other, older] = tables.acknowledgment_rows;
  assert.equal(mine.signature_name, "Test Staff");
  assert.equal(mine.signed_at, tables.obligation_signatures[0].signed_at);
  assert.equal(mine.opened_at, "2026-12-20T10:00:00Z");
  assert.equal(other.signed_at, null);
  assert.equal(older.signed_at, null);
});

test("hosted: a sheet that refuses the signature is reported, not hidden", async () => {
  await assert.rejects(hostedWith(hostedTables(), "acknowledgment_rows").signObligation("s1", "Test Staff", "mark"), /signature sheet/);
});

test("both stores and every surface use the one count and the one line", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  for (const store of ["src/data/localApi.ts", "src/data/hostedApi.ts"]) assert.match(read(store), /withSheetCounts\(/, store);
  for (const surface of [
    "src/App.tsx",
    "src/features/AcknowledgmentSheet.tsx",
    "src/features/AssignedDocsPanel.tsx",
    "src/features/IndividualChart.tsx",
    "src/data/planStaff.ts",
  ]) assert.match(read(surface), /planSignatureLine\(/, surface);
  assert.doesNotMatch(read("src/pdf/acknowledgmentPdf.ts"), /signatureCount/);
});
