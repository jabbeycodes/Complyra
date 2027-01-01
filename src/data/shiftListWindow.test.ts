/**
 * listShifts answers "which shifts start in this window". It used to ask for
 * shifts that also END in it, so every one-day read lost the overnight: a
 * no-show at 11 PM, tonight's late clock-in and the last night of a pay period
 * were invisible. Both stores must hold it.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { SupabaseHrStore, createHrStore } from "./hrStore";
import { agencyDaysRange } from "./agencyTime";
import { chicagoShiftInstants } from "../features/coverage/coverageWeek";

const DAY = "2027-03-10";
const day = agencyDaysRange(DAY);
const ROWS = [
  { id: "last-night", ...chicagoShiftInstants("2027-03-09", "23:00", "07:00") },
  { id: "day", ...chicagoShiftInstants(DAY, "07:00", "15:00") },
  { id: "tonight", ...chicagoShiftInstants(DAY, "23:00", "07:00") },
  { id: "tomorrow", ...chicagoShiftInstants("2027-03-11", "07:00", "15:00") },
];

/** Run at a pinned Central time, so these dates never slip into the past. */
async function atTime<T>(stamp: string, run: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ["Date"], now: new Date(`${stamp}:00-06:00`) });
  try {
    return await run();
  } finally {
    mock.timers.reset();
  }
}

/** A stand-in table that applies the filters the app really sends. */
function hostedStore() {
  const client = createClient("https://example.invalid", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const query = new URL(String(input)).searchParams;
        const passes = (row: Record<string, unknown>) =>
          [...query].every(([column, rule]) => {
            const [, op, value] = /^(gte|lte|gt|lt)\.(.*)$/.exec(rule) ?? [];
            if (!op) return true;
            const a = Date.parse(String(row[column])), b = Date.parse(value);
            return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
          });
        const rows = ROWS.map((r) => ({ id: r.id, starts_at: r.startsAt, ends_at: r.endsAt, status: "published" }));
        return new Response(JSON.stringify(rows.filter(passes)), { headers: { "Content-Type": "application/json" } });
      },
    },
  });
  return new SupabaseHrStore(client, "agency-w", "mgr-w");
}

test("hosted: a day's shifts include the overnight that starts that night, once", async () => {
  assert.deepEqual((await hostedStore().listShifts(day.from, day.to)).map((s) => s.id), ["day", "tonight"]);
});

test("demo store: the same answer", async () => {
  const store = createHrStore({ agencyId: "agency-window", userId: "mgr-w", roleKey: "administrator" });
  for (const row of ROWS) {
    await atTime("2027-03-01T09:00", () => store.createShift({
      siteId: "home", staffId: `dsp-${row.id}`, title: row.id, startsAt: row.startsAt, endsAt: row.endsAt, status: "published",
    } as Parameters<typeof store.createShift>[0]));
  }
  assert.deepEqual((await store.listShifts(day.from, day.to)).map((s) => s.title), ["day", "tonight"]);
});

test("the kiosk suggests the shift a person is here for, whatever side of midnight", async () => {
  const store = createHrStore({ agencyId: "agency-kiosk", userId: "mgr-k", roleKey: "administrator" });
  const add = (title: string, staffId: string, date: string, start: string, end: string) =>
    atTime("2027-03-01T09:00", () => store.createShift({
      siteId: "home", staffId, title, ...chicagoShiftInstants(date, start, end), status: "published",
    } as Parameters<typeof store.createShift>[0]));
  await add("last night", "nights", "2027-03-09", "23:00", "07:00");
  await add("tonight", "nights", DAY, "23:00", "07:00");
  await add("day", "double", DAY, "07:00", "15:00");
  await add("evening", "double", DAY, "15:00", "23:00");
  const at = async (stamp: string, staffId: string) =>
    (await atTime(stamp, () => store.suggestKioskShift(staffId, "home")))?.shiftLabel;
  assert.equal(await at("2027-03-10T00:20", "nights"), "last night", "80 minutes late for the one running");
  assert.equal(await at("2027-03-10T22:50", "nights"), "tonight");
  assert.equal(await at("2027-03-10T06:50", "double"), "day");
  assert.equal(await at("2027-03-10T14:50", "double"), "evening", "early for the second, not 8 hours late for the first");
});
