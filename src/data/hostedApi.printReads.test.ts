/**
 * T690: a printed record holds every row, or says it could not be read. The
 * hosted database hands back 1,000 rows at most and does not say it stopped,
 * so these run the real HostedApi against a fake that does the same.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { readAllRows } from "./readAllRows";
import type { SessionUser } from "./types";

type Row = Record<string, any>;
const CAP = 1000;
const AGENCY = "agency-1";
const PERSON = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

/** A PostgREST-shaped client: filters, sorts, counts, and never returns more than CAP rows. */
function cappedClient(tables: Record<string, Row[]>, requests: string[] = []) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const sorts: [string, boolean][] = [];
    let window: [number, number] = [0, Infinity];
    let counted = false;
    const keep = (test: (row: Row) => boolean) => { rows = rows.filter(test); return query; };
    const query: any = {
      select: (_: string, options?: { count?: string }) => { counted = options?.count === "exact"; return query; },
      eq: (col: string, value: unknown) => keep((row) => row[col] === value),
      neq: (col: string, value: unknown) => keep((row) => row[col] !== value),
      is: (col: string, value: unknown) => keep((row) => (row[col] ?? null) === value),
      in: (col: string, values: unknown[]) => keep((row) => values.includes(row[col])),
      gte: (col: string, value: string) => keep((row) => row[col] >= value),
      lte: (col: string, value: string) => keep((row) => row[col] <= value),
      or: (words: string) => {
        const [, own, linked] = words.match(/^individual_id\.eq\.([\w-]+),linked_individual_ids\.cs\.\{([\w-]+)\}$/) ?? [];
        assert.ok(own && linked, `unexpected filter ${words}`);
        return keep((row) => row.individual_id === own || (row.linked_individual_ids ?? []).includes(linked));
      },
      order: (col: string, options?: { ascending?: boolean }) => { sorts.push([col, options?.ascending !== false]); return query; },
      limit: (n: number) => { window = [0, n - 1]; return query; },
      range: (a: number, b: number) => { window = [a, b]; return query; },
      single: async () => ({ data: rows[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (ok: (value: unknown) => unknown, bad: (error: unknown) => unknown) => {
        requests.push(table);
        const sorted = [...rows].sort((a, b) => {
          for (const [col, up] of sorts) {
            const order = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
            if (order) return up ? order : -order;
          }
          return 0;
        });
        const data = sorted.slice(window[0], Math.min(window[1] + 1, window[0] + CAP));
        return Promise.resolve({ data, error: null, count: counted ? rows.length : null }).then(ok, bad);
      },
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

const session = {
  userId: "u1", fullName: "Test Admin", roleKey: "administrator", role: "administrator", agencyId: AGENCY, agencyName: "Sample Agency",
  siteId: null, permissions: { "individuals.view": true }, platformAdmin: false,
} as unknown as SessionUser;

function hosted(tables: Record<string, Row[]>, requests?: string[]) {
  const api = new HostedApi(cappedClient({ individuals: [{ id: PERSON, agency_id: AGENCY }], ...tables }, requests));
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => session;
  return api;
}
const day = (i: number) => `2026-11-${String((i % 30) + 1).padStart(2, "0")}`;
const many = (n: number, row: (i: number) => Row) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${String(i).padStart(6, "0")}`, agency_id: AGENCY, individual_id: PERSON, ...row(i) }));
const distinct = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size;

test("one week with more than 1,000 dose marks is read whole", async () => {
  const api = hosted({ med_dose_marks: many(1_240, (i) => ({ medication_id: `m${i % 31}`, dose_date: `2026-11-0${(i % 8) + 1}`, dose_time: "08:00", status: "given" })) });
  const marks = await api.getMedDoseMarksInRange(PERSON, "2026-11-01", "2026-11-08");
  assert.equal(marks.length, 1_240);
  assert.equal(distinct(marks), 1_240);
});

test("more than 1,000 shift notes in the printed dates are read whole; the chart keeps its newest 30", async () => {
  const requests: string[] = [];
  const api = hosted({
    shift_notes: [...many(2_150, (i) => ({ note_date: day(i), created_at: `${day(i)}T12:00:00Z`, summary: "Good day" })), { id: "older", agency_id: AGENCY, individual_id: PERSON, note_date: "2026-10-31", created_at: "" }],
    shift_note_task_scores: many(2_150, (i) => ({ note_id: `r${String(i).padStart(6, "0")}`, task_id: "t1", level_id: "y" })),
  }, requests);
  const { notes } = await api.getIspData(PERSON, { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(notes.length, 2_150);
  assert.equal(distinct(notes), 2_150);
  assert.ok(notes.every((note) => note.scores.length === 1), "every note keeps its scores");
  assert.equal(requests.filter((table) => table === "shift_notes").length, 3);
  assert.equal((await api.getIspData(PERSON)).notes.length, 30);
});

test("one person's event reports are found in a home with more than 1,000", async () => {
  const report = (over: Row) => ({ site_id: "home-1", status: "submitted", resolution_status: "resolved", event_type: "Fall", event_date: "2026-11-10", linked_individual_ids: [], ...over });
  const tables = { ger_reports: [
    ...many(1_300, (i) => report({ individual_id: OTHER, event_date: day(i) })),
    { id: "own", agency_id: AGENCY, ...report({ individual_id: PERSON }) },
    { id: "linked", agency_id: AGENCY, ...report({ individual_id: OTHER, linked_individual_ids: [PERSON] }) },
    { id: "earlier", agency_id: AGENCY, ...report({ individual_id: PERSON, event_date: "2026-10-31" }) },
  ] };
  const requests: string[] = [];
  const found = await hosted(tables, requests).listGerReports({ siteId: "home-1", individualId: PERSON, from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(found.map((row) => row.id).sort(), ["linked", "own"]);
  assert.equal(requests.length, 1, "the rest of the home's reports are not pulled down");
  assert.equal((await hosted(tables).listGerReports({ siteId: "home-1" })).length, 1_303, "the home's own list is whole too");
});

test("one person's event reports are found at every home they were filed at, and only theirs", async () => {
  const report = (id: string, over: Row) => ({ id, agency_id: AGENCY, individual_id: PERSON, site_id: "new-home", status: "submitted", resolution_status: "resolved", event_type: "Fall", event_date: "2026-11-10", linked_individual_ids: [], ...over });
  const old = report("old", { site_id: "old-home", event_date: "2026-11-03" });
  const now = report("now", {});
  const linked = report("linked", { site_id: "old-home", individual_id: OTHER, linked_individual_ids: [PERSON] });
  const draft = report("draft", { site_id: "old-home", status: "draft" });
  const housemate = report("housemate", { site_id: "old-home", individual_id: OTHER });
  const earlier = report("earlier", { event_date: "2026-10-31" });
  const moved = (created_at: string) => ({ id: "move", agency_id: AGENCY, individual_id: PERSON, from_site_id: "old-home", created_at });
  const ask = (api: HostedApi) => api.listGerReportsAbout({ siteId: "new-home", individualId: PERSON, from: "2026-11-01", to: "2026-11-30" }).then((rows) => rows.map((row) => row.id).sort());

  const whole = { ger_reports: [old, now, linked, draft, housemate, earlier], individual_transfers: [moved("2026-11-05T18:00:00Z")] };
  assert.deepEqual(await ask(hosted(whole)), ["linked", "now", "old"]);

  const as = (tables: Record<string, Row[]>, over: Partial<SessionUser>, requests?: string[]) => {
    const api = hosted(tables, requests);
    (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => ({ ...session, ...over });
    return ask(api);
  };
  const manager = { roleKey: "house_manager", siteId: "new-home" };
  assert.deepEqual(await as(whole, { roleKey: "nurse", siteId: "other-home" }), ["linked", "now", "old"]);
  // The new home's manager cannot read the old home's list, so the answer is an error, never a short list.
  await assert.rejects(as({ ...whole, individual_transfers: [] }, manager), /outside your access/, "a report at the old home");
  // The database hides "linked" from this reader, so the move is the only sign that something may be missing.
  await assert.rejects(as({ ger_reports: [now], individual_transfers: whole.individual_transfers }, manager), /outside your access/, "a move this month");
  // 11:30 PM Central on October 31 is November 1 in UTC; the whole of November was lived at the new home.
  assert.deepEqual(await as({ ger_reports: [now, draft], individual_transfers: [moved("2026-11-01T04:30:00Z")] }, manager), ["now"], "moved before the month");

  for (const over of [{ ...manager, siteId: "old-home" }, { roleKey: "dsp", siteId: "new-home" }, { roleKey: "hr" }, { permissions: {} }]) {
    const requests: string[] = [];
    await assert.rejects(as(whole, over as Partial<SessionUser>, requests), /outside your access/);
    assert.deepEqual(requests, [], "nothing is pulled down");
  }
});

test("one person's appointments are read whole", async () => {
  const api = hosted({ appointments: [
    ...many(1_100, (i) => ({ starts_on: day(i), start_time: "10:00:00", end_time: "11:00:00", consultant: "Test Doctor" })),
    { id: "other", agency_id: AGENCY, individual_id: OTHER, starts_on: "2026-11-02" },
  ] });
  assert.equal((await api.listAppointments(PERSON)).length, 1_100);
});

test("one person's month of health records is read whole, and a voided entry does not hide a short read", async () => {
  const entries = many(1_400, (i) => ({ kind: "sleep", occurred_on: day(i), details: {}, note: "", voided_at: i === 3 ? "2026-11-20T00:00:00Z" : null }));
  const api = hosted({ health_track_entries: [...entries, { ...entries[0], id: "later", occurred_on: "2026-12-02" }] });
  const rows = await api.listHealthTrackEntries({ individualId: PERSON, range: { from: "2026-11-01", to: "2026-11-30" } });
  assert.equal(rows.length, 1_399);
  assert.ok(rows.every((row) => row.occurredOn.startsWith("2026-11")));
});

test("a read that comes back short fails instead of passing for complete", async () => {
  const short = (pages: { data: Row[] | null; count: number | null; error?: { message: string } }[]) => {
    let at = 0;
    return readAllRows(async () => ({ error: null, ...pages[Math.min(at++, pages.length - 1)] }), "Could not load it.");
  };
  const rows = many(4, () => ({}));
  assert.equal((await short([{ data: rows, count: 4 }])).length, 4);
  assert.equal((await short([{ data: [], count: 0 }])).length, 0);
  // The server stopped early and gave nothing more.
  await assert.rejects(short([{ data: rows, count: 9 }, { data: [], count: 9 }]), /Could not load it/);
  // No count to check against: the rows cannot be called complete.
  await assert.rejects(short([{ data: rows, count: null }]), /Could not load it/);
  // Something was saved or removed between pages, so a row may have been skipped.
  await assert.rejects(short([{ data: rows.slice(0, 2), count: 4 }, { data: rows.slice(2), count: 5 }]), /Could not load it/);
  await assert.rejects(short([{ data: rows.slice(0, 2), count: 4 }, { data: rows.slice(1, 3), count: 4 }]), /Could not load it/);
  await assert.rejects(short([{ data: null, count: null, error: { message: "offline" } }]), /offline/);
});
