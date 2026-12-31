import { test } from "node:test";
import assert from "node:assert/strict";
import type { HealthTrackEntry } from "../../data/healthTrack";
import {
  EPISODIC_HEALTH_KINDS,
  MOBILE_HEALTH_KINDS,
  healthHomeStatuses,
  healthTodaySummary,
  initialHealthDetails,
  todaysHealthEntryCount,
  trackerStatus,
} from "./health";

const TODAY = "2026-10-29";

function entry(
  partial: Partial<HealthTrackEntry> & Pick<HealthTrackEntry, "kind" | "occurredOn">,
): HealthTrackEntry {
  return {
    id: `e-${partial.kind}-${partial.occurredOn}-${Math.random()}`,
    agencyId: "agency",
    individualId: "person",
    title: "Entry",
    details: {},
    flaggedAbnormal: false,
    note: "",
    recordedByUserId: "staff",
    createdAt: `${partial.occurredOn}T12:00:00.000Z`,
    ...partial,
  };
}

test("the mobile home carries exactly the eight day-to-day trackers", () => {
  // Vital signs lead; medications sit above every log as the MAR door.
  assert.deepEqual([...MOBILE_HEALTH_KINDS], [
    "vitals",
    "weight",
    "intake",
    "elimination",
    "glucose",
    "skin",
    "seizure",
    "menses",
  ]);
  // Medications are the MAR's own view — never a tracker kind here.
  assert.ok(!(MOBILE_HEALTH_KINDS as readonly string[]).includes("medications"));
});

test("a tracker with entries today reports the count and the latest headline", () => {
  const entries = [
    entry({
      kind: "intake",
      occurredOn: TODAY,
      title: "Breakfast — ate most",
      createdAt: `${TODAY}T13:00:00.000Z`,
    }),
    entry({
      kind: "intake",
      occurredOn: TODAY,
      title: "Water — 8 oz",
      createdAt: `${TODAY}T15:30:00.000Z`,
    }),
    entry({ kind: "intake", occurredOn: "2026-10-28", title: "Dinner — ate all" }),
  ];
  const status = trackerStatus(entries, "intake", TODAY);
  assert.equal(status.todayCount, 2);
  assert.equal(status.text, "2 logged today · latest: Water — 8 oz");
});

test("a single entry today names it without a count prefix", () => {
  const entries = [
    entry({
      kind: "elimination",
      occurredOn: TODAY,
      title: "Bowel movement — medium, formed",
      details: { timeOfDay: "09:15" },
    }),
  ];
  const status = trackerStatus(entries, "elimination", TODAY);
  assert.equal(status.todayCount, 1);
  assert.equal(
    status.text,
    "Logged today · Bowel movement — medium, formed · 9:15 AM",
  );
});

test("a daily tracker with nothing today points at the last entry", () => {
  const entries = [
    entry({ kind: "vitals", occurredOn: "2026-10-27", title: "Temp 98.4°F" }),
  ];
  const status = trackerStatus(entries, "vitals", TODAY);
  assert.equal(status.todayCount, 0);
  assert.equal(
    status.text,
    "Nothing yet today · last: Tue, Oct 27 · Temp 98.4°F",
  );
});

test("episodic kinds report the last-logged date, never a missing-today frame", () => {
  assert.ok(EPISODIC_HEALTH_KINDS.has("seizure"));
  assert.ok(EPISODIC_HEALTH_KINDS.has("menses"));
  const entries = [
    entry({
      kind: "seizure",
      occurredOn: "2026-09-14",
      title: "Tonic-clonic — 2 min",
    }),
  ];
  const status = trackerStatus(entries, "seizure", TODAY);
  assert.equal(status.todayCount, 0);
  assert.equal(status.text, "Last logged Mon, Sep 14 · Tonic-clonic — 2 min");
});

test("a later no-activity check never hides the last seizure", () => {
  const seizure = (occurredOn: string, details: Record<string, string> = {}) =>
    entry({ kind: "seizure", occurredOn, title: "Tonic-clonic — 2 min", details, createdAt: `${occurredOn}T15:00:00.000Z` });
  const check = entry({
    kind: "seizure",
    occurredOn: TODAY,
    title: "No seizure activity observed",
    details: { entryType: "no activity", timeOfDay: "14:00" },
    createdAt: `${TODAY}T19:00:00.000Z`,
  });

  const sameDay = trackerStatus([seizure(TODAY, { timeOfDay: "09:00" }), check], "seizure", TODAY);
  assert.equal(
    sameDay.detail,
    "Last seizure today at 9:00 AM. Latest: No seizure activity observed · 2:00 PM",
  );
  assert.match(sameDay.text, /Last seizure today at 9:00 AM/);

  const earlier = trackerStatus([seizure("2026-09-14"), check], "seizure", TODAY);
  assert.equal(
    earlier.detail,
    "Last seizure Mon, Sep 14. No seizure activity observed · 2:00 PM",
  );

  // With no seizure on record there is nothing to add, and a seizure that is
  // itself the newest entry already says so.
  assert.equal(trackerStatus([check], "seizure", TODAY).detail, "No seizure activity observed · 2:00 PM");
  assert.equal(trackerStatus([seizure(TODAY)], "seizure", TODAY).detail, "Tonic-clonic — 2 min");
});

test("a tracker never logged says so plainly", () => {
  const status = trackerStatus([], "skin", TODAY);
  assert.equal(status.todayCount, 0);
  assert.equal(status.lastEntry, null);
  assert.equal(status.text, "Nothing logged yet");
});

test("the home statuses come back in display order for every kind", () => {
  const statuses = healthHomeStatuses(
    [entry({ kind: "glucose", occurredOn: TODAY, title: "Glucose 96 mg/dL" })],
    TODAY,
  );
  assert.deepEqual(
    statuses.map((row) => row.kind),
    [...MOBILE_HEALTH_KINDS],
  );
  assert.equal(statuses.find((row) => row.kind === "glucose")?.todayCount, 1);
});

test("today's entry count sums the phone trackers and nothing else", () => {
  const entries = [
    entry({ kind: "intake", occurredOn: TODAY }),
    entry({ kind: "intake", occurredOn: TODAY }),
    entry({ kind: "seizure", occurredOn: TODAY }),
    entry({ kind: "weight", occurredOn: TODAY }),
    entry({ kind: "vitals", occurredOn: "2026-10-28" }),
    // Chart-only kinds are not on the phone — never counted.
    entry({ kind: "lab", occurredOn: TODAY }),
    entry({ kind: "sleep", occurredOn: TODAY }),
  ];
  assert.equal(todaysHealthEntryCount(entries, TODAY), 4);
  assert.equal(todaysHealthEntryCount([], TODAY), 0);
});

test("quick-log sheets prefill the time of day only for kinds that carry one", () => {
  const now = new Date("2026-10-29T14:05:00.000Z"); // 9:05 AM Central (CDT)
  assert.equal(initialHealthDetails("seizure", now).timeOfDay, "09:05");
  assert.equal(initialHealthDetails("glucose", now).timeOfDay, "09:05");
  // T493: a vitals check now captures its time, prefilled to Central now.
  assert.equal(initialHealthDetails("vitals", now).timeOfDay, "09:05");
  assert.deepEqual(initialHealthDetails("skin", now), {});
});

test("each status splits into a short when line and a detail line", () => {
  const today = trackerStatus(
    [
      entry({ kind: "intake", occurredOn: TODAY, title: "Lunch — ate all", createdAt: `${TODAY}T18:00:00.000Z` }),
      entry({ kind: "intake", occurredOn: TODAY, title: "Breakfast — ate half" }),
    ],
    "intake",
    TODAY,
  );
  assert.equal(today.state, "today");
  assert.equal(today.when, "2 logged today");
  assert.equal(today.detail, "Latest: Lunch — ate all");

  const daily = trackerStatus(
    [entry({ kind: "vitals", occurredOn: "2026-10-27", title: "Temp 98.4°F" })],
    "vitals",
    TODAY,
  );
  assert.equal(daily.state, "earlier");
  assert.equal(daily.when, "Nothing yet today · last Tue, Oct 27");
  assert.equal(daily.detail, "Temp 98.4°F");

  const episodic = trackerStatus(
    [entry({ kind: "seizure", occurredOn: "2026-09-14", title: "Tonic-clonic — 2 min" })],
    "seizure",
    TODAY,
  );
  assert.equal(episodic.when, "Last logged Mon, Sep 14");

  const never = trackerStatus([], "menses", TODAY);
  assert.deepEqual([never.state, never.when, never.detail], ["never", "Nothing logged yet", ""]);
});

test("the day summary counts trackers logged today, never a target", () => {
  assert.equal(healthTodaySummary(healthHomeStatuses([], TODAY)), "Nothing logged yet today");
  const statuses = healthHomeStatuses(
    [
      entry({ kind: "glucose", occurredOn: TODAY }),
      entry({ kind: "vitals", occurredOn: TODAY }),
      entry({ kind: "vitals", occurredOn: TODAY }),
    ],
    TODAY,
  );
  assert.equal(healthTodaySummary(statuses), "2 trackers logged today");
  assert.equal(
    healthTodaySummary(healthHomeStatuses([entry({ kind: "skin", occurredOn: TODAY })], TODAY)),
    "1 tracker logged today",
  );
});

test("weight is logged when it is taken, and a newer weight from vitals is named", () => {
  const weighIn = entry({
    kind: "weight", occurredOn: "2026-10-20", title: "Weight 152 lb", details: { weightLb: "152" },
  });
  const vitals = entry({
    kind: "vitals", occurredOn: "2026-10-27", title: "Pulse 72", details: { pulse: "72", weightLb: "154.5" },
  });

  const alone = trackerStatus([weighIn], "weight", TODAY);
  assert.equal(alone.when, "Last logged Tue, Oct 20", "never a missing-today frame");
  assert.equal(alone.detail, "Weight 152 lb");

  const newer = trackerStatus([weighIn, vitals], "weight", TODAY);
  assert.equal(newer.detail, "154.5 lb with vitals Tue, Oct 27. Weight 152 lb");
  assert.equal(newer.todayCount, 0, "the vitals check is counted once, under Vitals");

  const onlyVitals = trackerStatus([vitals], "weight", TODAY);
  assert.equal(onlyVitals.when, "Nothing logged yet");
  assert.equal(onlyVitals.detail, "154.5 lb with vitals Tue, Oct 27.");
  assert.match(onlyVitals.text, /154\.5 lb with vitals/);

  // An older vitals weight says nothing the weigh-in does not.
  const older = { ...vitals, occurredOn: "2026-10-01" };
  assert.equal(trackerStatus([weighIn, older], "weight", TODAY).detail, "Weight 152 lb");
});
