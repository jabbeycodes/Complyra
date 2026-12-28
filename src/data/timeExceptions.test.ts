import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SHIFT_MATCH_LEAD_MINUTES, SHIFT_MATCH_TAIL_MINUTES } from "./hr";
import type { HrMissedPunchReport, HrPunch, HrShift } from "./hr";
import {
  CRITICAL_KINDS,
  TIMECARD_SCORE_FORMULA,
  TIME_EXCEPTION_KINDS,
  buildTimeExceptions,
  deriveTimeExceptions,
  describeTimeException,
  filterForAnchor,
  filterTimeExceptions,
  missedPunchDenyNeedsNote,
  timeExceptionOverrideProblem,
  timeExceptionTileCounts,
  timecardScore,
  type TimeException,
  type TimeExceptionAck,
} from "./timeExceptions";

/**
 * Time exception system. The fixture is the SAME one the database suite uses
 * (supabase/tests/time_exception_system.sql), so the TypeScript rules and
 * private.derive_time_exceptions are pinned to the same answers.
 */
const A = "agency-1";
const HOME_A = "site-a";
const HOME_B = "site-b";

function punch(id: string, staffId: string, siteId: string, kind: HrPunch["kind"], punchedAt: string, extra: Partial<HrPunch> = {}): HrPunch {
  return { id, agencyId: A, siteId, staffId, kind, punchedAt, source: "web", note: null, shiftId: null, ...extra };
}

const shift: HrShift = {
  id: "shift-1",
  agencyId: A,
  siteId: HOME_B,
  staffId: "dsp-b",
  title: "Day",
  startsAt: "2026-11-07T14:00:00Z",
  endsAt: "2026-11-07T22:00:00Z",
  status: "published",
  notes: null,
  createdBy: "pm",
};

const punches: HrPunch[] = [
  punch("p1", "dsp-a", HOME_A, "in", "2026-11-03T13:00:00Z"),
  punch("p2", "dsp-b", HOME_B, "out", "2026-11-05T22:00:00Z"),
  punch("p3", "dsp-b", HOME_B, "in", "2026-11-07T14:20:00Z"),
  punch("p4", "dsp-b", HOME_B, "out", "2026-11-07T22:00:00Z"),
  punch("p5", "hm-a", HOME_A, "out", "2026-11-08T22:00:00Z"),
  punch("p6", "reporter", HOME_A, "in", "2026-11-06T14:00:00Z"),
];

const report: HrMissedPunchReport = {
  id: "r1",
  agencyId: A,
  staffId: "reporter",
  siteId: HOME_A,
  workDate: "2026-11-06",
  claimedInAt: null,
  claimedOutAt: "2026-11-06T22:00:00Z",
  reason: "The kiosk froze at the end of my shift",
  status: "pending",
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  createdAt: "2026-11-07T01:00:00Z",
};

const NOW = "2026-12-18T18:00:00Z";
const range = { from: "2026-11-01", to: "2026-11-14" };

function derive(extra: Partial<Parameters<typeof deriveTimeExceptions>[0]> = {}) {
  return deriveTimeExceptions({ punches, shifts: [shift], reports: [report], nowIso: NOW, ...range, ...extra });
}

describe("deriveTimeExceptions — the shared fixture", () => {
  it("derives exactly the six exceptions the database derives", () => {
    const keys = derive().map((d) => `${d.key} ${d.severity} ${d.workDate}`).sort();
    assert.deepEqual(keys, [
      "late_in:p3 non_critical 2026-11-07",
      "missed_in:p2 critical 2026-11-05",
      "missed_in:p5 critical 2026-11-08",
      "missed_out:p1 critical 2026-11-03",
      "missed_out:p6 critical 2026-11-06",
      "report:r1 critical 2026-11-06",
    ]);
  });

  it("an employee report is critical until decided; deciding it resolves it", () => {
    const decided = { ...report, status: "approved" as const, reviewedBy: "hm-a", reviewedAt: "2026-11-07T15:00:00Z" };
    assert.ok(!derive({ reports: [decided] }).some((d) => d.kind === "reported_missed_punch"));
  });

  it("fixing the punch removes the exception (no stale row to close)", () => {
    const fixed = [...punches, punch("p7", "dsp-a", HOME_A, "out", "2026-11-03T21:00:00Z")];
    assert.ok(!derive({ punches: fixed }).some((d) => d.key === "missed_out:p1"));
  });

  it("an open clock-in is not missed until the shift end + 15 minutes, or 16 hours with no shift", () => {
    const open = [punch("q1", "x", HOME_A, "in", "2026-11-10T14:00:00Z")];
    const at = (now: string) => deriveTimeExceptions({ punches: open, shifts: [], reports: [], nowIso: now, ...range });
    assert.equal(at("2026-11-11T05:59:00Z").length, 0, "15h59m in: still working");
    assert.equal(at("2026-11-11T06:01:00Z")[0]?.kind, "missed_out", "past 16 hours: missed clock-out");
    const s: HrShift = { ...shift, id: "s2", staffId: "x", siteId: HOME_A, startsAt: "2026-11-10T14:00:00Z", endsAt: "2026-11-10T22:00:00Z" };
    const withShift = (now: string) => deriveTimeExceptions({ punches: open, shifts: [s], reports: [], nowIso: now, ...range });
    assert.equal(withShift("2026-11-10T22:14:00Z").length, 0);
    assert.equal(withShift("2026-11-10T22:16:00Z")[0]?.kind, "missed_out");
  });

  it("flags a double clock-in, offline punch, system clock-out and worked-past-schedule (the database's extra case)", () => {
    const s: HrShift = { ...shift, id: "s3", startsAt: "2026-11-10T14:00:00Z", endsAt: "2026-11-10T22:00:00Z" };
    const day = [
      punch("o1", "dsp-b", HOME_B, "in", "2026-11-10T14:00:00Z", { offline: true }),
      punch("o2", "dsp-b", HOME_B, "in", "2026-11-10T14:10:00Z"),
      punch("o3", "dsp-b", HOME_B, "out", "2026-11-10T23:00:00Z", { autoClockout: true }),
    ];
    const rows = deriveTimeExceptions({ punches: day, shifts: [s], reports: [], nowIso: NOW, from: "2026-11-10", to: "2026-11-10" });
    assert.deepEqual(rows.map((r) => r.kind).sort(), ["auto_clockout", "extra_in", "offline_punch", "over_schedule"]);
    const over = rows.find((r) => r.kind === "over_schedule")!;
    assert.equal(over.workedMinutes, 540);
    assert.equal(over.scheduledMinutes, 480);
  });

  it("early clock-ins match the person's nearest published shift (the database suite's section H)", () => {
    const s = (id: string, startsAt: string, endsAt: string, extra: Partial<HrShift> = {}): HrShift => ({ ...shift, id, startsAt, endsAt, ...extra });
    const day = (date: string, times: [HrPunch["kind"], string][], shifts: HrShift[], nowIso = NOW) =>
      deriveTimeExceptions({
        punches: times.map(([kind, at], i) => punch(`e${i}`, "dsp-b", HOME_B, kind, `${date}T${at}Z`)),
        shifts, reports: [], nowIso, from: date, to: date,
      });
    const own = (date: string) => s("own", `${date}T14:00:00Z`, `${date}T22:00:00Z`);

    // Two minutes early, never closed: due 15 minutes after the shift, not 16 hours after the clock-in.
    const open = (now: string) => day("2026-11-17", [["in", "13:58:00"]], [own("2026-11-17")], `2026-11-17T${now}Z`);
    assert.equal(open("22:14:00").length, 0);
    assert.deepEqual(open("22:16:00").map((r) => [r.kind, r.shiftEndsAt]), [["missed_out", "2026-11-17T22:00:00Z"]]);

    // Early for the second of two back-to-back shifts: not late for the first.
    const first = s("first", "2026-11-20T06:00:00Z", "2026-11-20T14:00:00Z");
    assert.deepEqual(day("2026-11-20", [["in", "13:58:00"], ["out", "22:00:00"]], [first, own("2026-11-20")]), []);

    // Closed before the shift began: not an early clock-out from it.
    assert.deepEqual(day("2026-11-23", [["in", "12:00:00"], ["out", "13:00:00"]], [own("2026-11-23")]), []);

    // An unassigned shift is never matched before it starts.
    const unassigned = { ...own("2026-11-26"), staffId: null };
    assert.deepEqual(day("2026-11-26", [["in", "13:00:00"], ["out", "15:00:00"]], [unassigned]), []);

    // Four hours before the start matches; a minute more does not.
    const long = (at: string) => day("2026-11-29", [["in", at], ["out", "22:00:00"]], [own("2026-11-29")]).map((r) => r.kind);
    assert.deepEqual(long("10:00:00"), ["over_schedule"]);
    assert.deepEqual(long("09:59:00"), []);
  });

  it("D71: location flags become non-critical location exceptions, never blocking approval", () => {
    const day = [
      punch("g1", "dsp-a", HOME_A, "in", "2026-11-10T14:00:00Z", { exceptionFlags: ["mock_location"] }),
      punch("g2", "dsp-a", null as unknown as string, "out", "2026-11-10T22:00:00Z", {
        exceptionFlags: ["outside_geofence"],
        geofenceSiteId: HOME_A,
        distanceM: 900,
      }),
      punch("g3", "dsp-b", HOME_B, "in", "2026-11-10T14:00:00Z", { exceptionFlags: ["no_location"] }),
      punch("g4", "dsp-b", HOME_B, "out", "2026-11-10T22:00:00Z"),
    ];
    const rows = deriveTimeExceptions({ punches: day, shifts: [], reports: [], nowIso: NOW, from: "2026-11-10", to: "2026-11-10" });
    assert.deepEqual(rows.map((r) => r.key).sort(), ["away_from_house:g2", "mock_location:g1", "no_location:g3"]);
    assert.ok(rows.every((r) => r.severity === "non_critical"));
    assert.equal(rows.find((r) => r.kind === "away_from_house")!.siteId, HOME_A, "a hub punch is scoped to the house it was checked against");
    assert.ok(!CRITICAL_KINDS.includes("away_from_house"));
    assert.equal(
      describeTimeException({ ...rows.find((r) => r.kind === "away_from_house")!, report: null, siteName: "Maple House" }),
      "Clocked out at 4:00 PM, about 0.6 miles from Maple House.",
    );
    assert.equal(
      describeTimeException({ ...rows.find((r) => r.kind === "no_location")!, report: null }),
      "Clocked in at 8:00 AM. The phone did not share a location.",
    );
    // An acknowledged row whose punch is gone has no distance to give.
    assert.equal(
      describeTimeException({ ...rows.find((r) => r.kind === "away_from_house")!, report: null, distanceM: null }),
      "Clocked out at 4:00 PM away from the house.",
    );
  });

  it("never flags worked-past-schedule on a day with no published shift", () => {
    const day = [punch("n1", "x", HOME_A, "in", "2026-11-10T14:00:00Z"), punch("n2", "x", HOME_A, "out", "2026-11-11T02:00:00Z")];
    assert.equal(deriveTimeExceptions({ punches: day, shifts: [], reports: [], nowIso: NOW, ...range }).length, 0);
  });

  it("pairs a night shift across the window edge and uses Central work dates", () => {
    // 10 PM Central Nov 14 → 6 AM Nov 15: in-window clock-in, out the next day.
    const night = [punch("w1", "x", HOME_A, "in", "2026-11-15T04:00:00Z"), punch("w2", "x", HOME_A, "out", "2026-11-15T12:00:00Z")];
    assert.equal(deriveTimeExceptions({ punches: night, shifts: [], reports: [], nowIso: NOW, ...range }).length, 0);
  });

  it("D59: break kinds never pair and never raise an exception", () => {
    const rows = deriveTimeExceptions({
      punches: [
        punch("b1", "x", HOME_A, "in", "2026-11-10T14:00:00Z"),
        punch("b2", "x", HOME_A, "break_in", "2026-11-10T16:00:00Z"),
        punch("b3", "x", HOME_A, "break_out", "2026-11-10T16:30:00Z"),
        punch("b4", "x", HOME_A, "out", "2026-11-10T22:00:00Z"),
      ],
      shifts: [],
      reports: [],
      nowIso: NOW,
      ...range,
    });
    assert.equal(rows.length, 0);
  });
});

describe("statuses, history and the score", () => {
  const ack: TimeExceptionAck = {
    id: "ack-1",
    agencyId: A,
    exceptionKey: "missed_out:p1",
    kind: "missed_out",
    staffId: "dsp-a",
    siteId: HOME_A,
    workDate: "2026-11-03",
    note: "Shift log shows a 3 PM clock-out",
    acknowledgedBy: "hm-a",
    acknowledgedAt: "2026-11-04T15:00:00Z",
    resolvedAt: null,
    resolvedBy: null,
    resolutionNote: null,
  };
  const names: Record<string, string> = { "hm-a": "House Manager A", reporter: "Reporter" };
  const nameOf = (id: string | null) => (id ? names[id] ?? null : null);

  it("acknowledging keeps the exception as acknowledged with actor, note and time in its history", () => {
    const rows = buildTimeExceptions({ derived: derive(), acks: [ack], reports: [report], ...range, nameOf });
    const row = rows.find((r) => r.key === "missed_out:p1")!;
    assert.equal(row.status, "acknowledged");
    const entry = row.history.find((h) => h.event === "acknowledged")!;
    assert.equal(entry.actorName, "House Manager A");
    assert.equal(entry.note, "Shift log shows a 3 PM clock-out");
    assert.equal(entry.at, "2026-11-04T15:00:00Z");
  });

  it("an acknowledged exception whose punch is fixed shows as resolved, with the fix in its history", () => {
    const fixed = [...punches, punch("p7", "dsp-a", HOME_A, "out", "2026-11-03T21:00:00Z")];
    const resolvedAck = { ...ack, resolvedAt: "2026-11-05T10:00:00Z", resolvedBy: "hm-a", resolutionNote: "the punch was fixed" };
    const rows = buildTimeExceptions({ derived: derive({ punches: fixed }), acks: [resolvedAck], reports: [report], ...range, nameOf });
    const row = rows.find((r) => r.key === "missed_out:p1")!;
    assert.equal(row.status, "resolved");
    assert.deepEqual(row.history.map((h) => h.event), ["detected", "acknowledged", "resolved"]);
    assert.equal(row.history[2].actorName, "House Manager A");
  });

  it("a decided report is resolved with the decision and its note in the history", () => {
    const denied = { ...report, status: "denied" as const, reviewedBy: "hm-a", reviewedAt: "2026-11-07T15:00:00Z", reviewNote: "No shift that day" };
    const rows = buildTimeExceptions({ derived: derive({ reports: [denied] }), acks: [], reports: [denied], ...range, nameOf });
    const row = rows.find((r) => r.key === "report:r1")!;
    assert.equal(row.status, "resolved");
    assert.deepEqual(row.history.map((h) => [h.event, h.actorName, h.note]), [
      ["reported", "Reporter", "The kiosk froze at the end of my shift"],
      ["denied", "House Manager A", "No shift that day"],
    ]);
  });

  it("the seeded card's score matches its plain-words formula", () => {
    // Home B's employee: 1 critical (missed clock-in) + 1 non-critical (late) pending.
    const rows = buildTimeExceptions({ derived: derive(), acks: [], reports: [report], ...range }).filter((r) => r.staffId === "dsp-b");
    const result = timecardScore(rows);
    assert.equal(result.pendingCritical, 1);
    assert.equal(result.pendingNonCritical, 1);
    // Formula in words: start at 100, −15 per critical, −5 per non-critical.
    assert.equal(result.score, 100 - 15 * 1 - 5 * 1);
    assert.equal(result.score, 80);
    assert.equal(result.working, "100 − 15 × 1 critical − 5 × 1 non-critical = 80");
    assert.match(TIMECARD_SCORE_FORMULA, /starts at 100/i);
    assert.match(TIMECARD_SCORE_FORMULA, /critical exception still waiting takes off 15/);
    assert.match(TIMECARD_SCORE_FORMULA, /non-critical exception still waiting takes off 5/);
  });

  it("acknowledged and resolved exceptions take nothing off; the score never goes below 0", () => {
    const acked = [{ severity: "critical" as const, status: "acknowledged" as const }, { severity: "critical" as const, status: "resolved" as const }];
    assert.equal(timecardScore(acked).score, 100);
    assert.equal(timecardScore(acked).working, "Nothing is waiting, so the score is 100.");
    const many = Array.from({ length: 8 }, () => ({ severity: "critical" as const, status: "pending" as const }));
    assert.equal(timecardScore(many).score, 0);
    assert.match(timecardScore(many).working, /= -20, shown as 0$/);
  });

  it("filters by status, severity, house and reports only; tiles count pending only", () => {
    const rows: TimeException[] = buildTimeExceptions({ derived: derive(), acks: [ack], reports: [report], ...range });
    const tiles = timeExceptionTileCounts(rows);
    assert.deepEqual(tiles, { critical: 4, nonCritical: 1, missedPunchPending: 1 });
    assert.equal(filterTimeExceptions(rows, { status: "pending", severity: "critical", siteId: HOME_A }).length, 3);
    assert.equal(filterTimeExceptions(rows, { status: "acknowledged", severity: "all", siteId: "" }).length, 1);
    assert.equal(filterTimeExceptions(rows, filterForAnchor("exceptions-missed-punch")!).length, 1);
    assert.equal(filterTimeExceptions(rows, filterForAnchor("exceptions-noncritical")!).length, 1);
    assert.equal(filterForAnchor("nope"), null);
  });
});

describe("rules both stores and the database share", () => {
  it("a denial needs a note; an approval does not", () => {
    assert.equal(missedPunchDenyNeedsNote(false, "  "), true);
    assert.equal(missedPunchDenyNeedsNote(false, "No shift that day"), false);
    assert.equal(missedPunchDenyNeedsNote(true, ""), false);
  });

  it("approving over pending critical exceptions needs an override note", () => {
    assert.match(timeExceptionOverrideProblem(2, "") ?? "", /override note/);
    assert.equal(timeExceptionOverrideProblem(2, "Checked the house log"), null);
    assert.equal(timeExceptionOverrideProblem(0, ""), null);
  });

  it("every kind has a label, reason code and severity; criticals are the four unpaired / reported kinds", () => {
    for (const [kind, info] of Object.entries(TIME_EXCEPTION_KINDS)) {
      assert.ok(info.label && info.reasonCode && info.help, kind);
    }
    assert.deepEqual([...CRITICAL_KINDS].sort(), ["extra_in", "missed_in", "missed_out", "reported_missed_punch"]);
  });

  it("wording is built from the facts, never from server prose", () => {
    const row = derive().find((d) => d.key === "late_in:p3")!;
    assert.equal(describeTimeException({ ...row, report: null }), "Clocked in at 8:20 AM; the shift started at 8:00 AM.");
  });

  it("the database half carries the same kinds, keys and windows", () => {
    // D71 (20261224200000) adds the location kinds on top of the #495 derivation.
    const sql =
      readFileSync(new URL("../../supabase/migrations/20261218213000_time_exception_system.sql", import.meta.url), "utf8") +
      readFileSync(new URL("../../supabase/migrations/20261224200000_d71_gps_clock_lock.sql", import.meta.url), "utf8");
    for (const kind of Object.keys(TIME_EXCEPTION_KINDS)) assert.ok(sql.includes(`'${kind}'::text`), `${kind} derived in SQL`);
    for (const prefix of ["missed_out:", "missed_in:", "extra_in:", "late_in:", "early_out:", "offline:", "auto_clockout:", "over_schedule:", "report:"]) {
      assert.ok(sql.includes(`'${prefix}'`), `${prefix} key in SQL`);
    }
    assert.ok(sql.includes("interval '15 minutes'") && sql.includes("interval '16 hours'") && sql.includes("interval '60 minutes'"));
    const match = readFileSync(new URL("../../supabase/migrations/20261228180000_early_clock_in_shift_match.sql", import.meta.url), "utf8");
    assert.ok(match.includes(`hs.starts_at - interval '${SHIFT_MATCH_LEAD_MINUTES / 60} hours'`), "early reach");
    assert.ok(match.includes(`hs.ends_at + interval '${SHIFT_MATCH_TAIL_MINUTES} minutes'`), "reach after the end");
    assert.ok(sql.includes("'timecard.exception_override'") && sql.includes("'timeclock.exception_acknowledged'"));
    assert.ok(sql.includes("'timeclock.manage_exceptions'])"), "the grant path carries the key");
  });
});
