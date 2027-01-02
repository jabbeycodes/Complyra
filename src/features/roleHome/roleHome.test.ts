import { METER_COLORS } from "../../components/meterTones";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PlanStackView } from "../../data/planStack";
import type { HealthTrackEntry } from "../../data/healthTrack";
import type { GerReport } from "../../data/ger";
import {
  appointmentTally,
  delegationTally,
  gerTally,
  houseWorkTally,
  immunizationTally,
  marTodayTally,
  orderReviewTally,
  renewalTally,
  roleHomeKind,
  tallySegments,
} from "./roleHome";

const TODAY = "2026-12-07";

function renewal(kind: string, status: "current" | "due_soon" | "overdue", nextDueOn: string) {
  return {
    id: `r-${kind}-${nextDueOn}`,
    agencyId: "a",
    individualId: "x",
    kind,
    title: kind === "flu_shot" ? "Flu shot" : kind,
    intervalMonths: 12,
    lastUploadedOn: null,
    nextDueOn,
    lastDocumentTitle: null,
    lastEvidenceKind: null,
    fileId: null,
    status,
    files: [],
  };
}

function stack(individualId: string, extra: Partial<PlanStackView> = {}): PlanStackView {
  return {
    individualId,
    individualName: `Individual ${individualId}`,
    profile: {} as PlanStackView["profile"],
    required: [],
    checked: [],
    renewals: [],
    carePlan: null,
    medications: [],
    staffTraining: [],
    myTraining: null,
    mySubmissionAt: null,
    canSubmit: false,
    appointments: [],
    ...extra,
  } as PlanStackView;
}

test("role homes exist only for house managers and nurses", () => {
  assert.equal(roleHomeKind("house_manager"), "house_manager");
  assert.equal(roleHomeKind("nurse"), "nurse");
  for (const role of [
    "administrator",
    "program_manager",
    "degreed_professional_manager",
    "hr",
    "auditor",
    "dsp",
    null,
    undefined,
  ]) {
    assert.equal(roleHomeKind(role), null, `${role} keeps today's Overview`);
  }
});

test("renewal tallies read the chart's own status and drop Individuals outside scope", () => {
  const stacks = [
    stack("in-1", {
      renewals: [
        renewal("annual_physical", "overdue", "2026-11-01"),
        renewal("dental", "current", "2027-05-01"),
      ] as PlanStackView["renewals"],
    }),
    stack("in-2", {
      renewals: [renewal("annual_physical", "due_soon", "2026-12-20")] as PlanStackView["renewals"],
    }),
    stack("out-1", {
      renewals: [renewal("annual_physical", "overdue", "2026-01-01")] as PlanStackView["renewals"],
    }),
  ];
  const scope = new Set(["in-1", "in-2"]);
  const physicals = renewalTally(stacks, scope, "annual_physical");
  assert.deepEqual(
    { current: physicals.current, dueSoon: physicals.dueSoon, overdue: physicals.overdue, total: physicals.total },
    { current: 0, dueSoon: 1, overdue: 1, total: 2 },
    "the out-of-scope Individual's overdue physical is not counted",
  );
  assert.deepEqual(physicals.next, { label: "Individual in-1", date: "2026-11-01", individualId: "in-1" }, "earliest open item first");
  const dental = renewalTally(stacks, scope, "dental");
  assert.equal(dental.current, 1);
  assert.equal(dental.next, null, "nothing open → no next-due line");
});

test("immunizations combine the flu-shot renewal with each vaccine's latest logged next-due date", () => {
  const entry = (id: string, vaccineName: string, occurredOn: string, nextDueOn: string) =>
    ({
      id,
      kind: "immunization",
      occurredOn,
      details: { vaccineName, doseLabel: "", nextDueOn },
    }) as unknown as HealthTrackEntry;
  const stacks = [
    stack("in-1", { renewals: [renewal("flu_shot", "current", "2027-10-01")] as PlanStackView["renewals"] }),
  ];
  const entries = new Map<string, HealthTrackEntry[]>([
    [
      "in-1",
      [
        // Older hepatitis B dose superseded by a newer one: not overdue.
        entry("e1", "Hepatitis B", "2025-01-01", "2025-06-01"),
        entry("e2", "Hepatitis B", "2026-11-01", "2026-12-20"),
        entry("e3", "Tetanus", "2016-01-01", "2026-01-01"),
      ],
    ],
    ["out-1", [entry("e4", "Tetanus", "2016-01-01", "2026-01-01")]],
  ]);
  const t = immunizationTally(stacks, new Set(["in-1"]), entries, TODAY, new Date("2026-12-07T18:00:00Z"));
  assert.equal(t.total, 3, "flu shot + one row per vaccine, in scope only");
  assert.equal(t.current, 1);
  assert.equal(t.dueSoon, 1, "next hepatitis B dose inside 30 days");
  assert.equal(t.overdue, 1, "tetanus next dose has passed");
  assert.equal(t.next?.date, "2026-01-01");
});

test("appointments: this week and past visits not closed out, in scope only", () => {
  const appt = (startsOn: string, completed = false) => ({
    id: startsOn,
    startsOn,
    completedAt: completed ? "2026-12-01T10:00:00Z" : null,
    deletedAt: null,
  });
  const stacks = [
    stack("in-1", {
      appointments: [appt("2026-12-09"), appt("2026-12-20"), appt("2026-12-01"), appt("2026-11-30", true)],
    } as unknown as Partial<PlanStackView>),
    stack("out-1", { appointments: [appt("2026-12-08")] } as unknown as Partial<PlanStackView>),
  ];
  const t = appointmentTally(stacks, new Set(["in-1"]), TODAY);
  assert.equal(t.thisWeek, 1);
  assert.equal(t.awaitingCloseOut, 1);
  assert.deepEqual(t.next, { label: "Individual in-1", date: "2026-12-09" });
});

test("medication orders awaiting review: drafts, expiring and expired active orders", () => {
  const order = (individualId: string, status: string, endReviewDate: string | null) => ({
    individualId,
    status,
    endReviewDate,
  });
  const t = orderReviewTally(
    [
      order("in-1", "draft", null),
      order("in-1", "active", "2026-12-10"),
      order("in-1", "active", "2026-12-01"),
      order("in-1", "active", null),
      order("in-1", "discontinued", "2026-12-01"),
      order("out-1", "draft", null),
    ] as never,
    new Set(["in-1"]),
    TODAY,
  );
  assert.deepEqual(t, { drafts: 1, expiring: 1, expired: 1, ok: 1 });
});

test("MAR today: on time / late / missed + unmarked past window", () => {
  const t = marTodayTally(
    [
      { status: "given", late: false },
      { status: "given", late: true },
      { status: "missed" },
      { status: "loa" },
    ],
    2,
  );
  assert.deepEqual(
    { current: t.current, dueSoon: t.dueSoon, overdue: t.overdue, total: t.total },
    { current: 2, dueSoon: 1, overdue: 3, total: 6 },
  );
});

test("delegations use the one delegation status vocabulary", () => {
  const view = (item: Record<string, unknown>) => ({ item: { kind: "delegation", ...item } });
  const stacks = [
    stack("in-1", {
      required: [
        view({ enabled: true, rnSignedAt: "2026-11-01", delegationForm: null }),
        view({ enabled: true, rnSignedAt: null, delegationForm: null }),
        view({ kind: "pcsp" }),
      ],
    } as unknown as Partial<PlanStackView>),
    stack("out-1", {
      required: [view({ enabled: true, rnSignedAt: null, delegationForm: null })],
    } as unknown as Partial<PlanStackView>),
  ];
  assert.deepEqual(delegationTally(stacks, new Set(["in-1"]), TODAY), { active: 1, pending: 1, expired: 0 });
});

test("event reports are counted only at the viewer's sites", () => {
  const report = (siteId: string, status: string) =>
    ({ siteId, status, resolutionStatus: "open", resolutionDueOn: null }) as unknown as GerReport;
  const t = gerTally(
    [report("site-a", "submitted"), report("site-a", "approved"), report("site-b", "submitted")],
    new Set(["site-a"]),
  );
  // T849: two reports are two pieces of work. The submitted one used to count
  // as awaiting review and again as open follow-up, so the tile said 3 open.
  assert.equal(t.awaitingReview, 1);
  assert.equal(t.followUpOpen, 1, "only the approved one is open follow-up");
});

test("house work groups by kind and counts overdue", () => {
  assert.deepEqual(
    houseWorkTally([
      { title: "Weekly checklist", overdue: true },
      { title: "Weekly checklist", overdue: false },
      { title: "Emergency drills", overdue: false },
    ]),
    [
      { title: "Weekly checklist", open: 2, overdue: 1 },
      { title: "Emergency drills", open: 1, overdue: 0 },
    ],
  );
});

test("tile segments wear the house-donut palette with renamable labels", () => {
  const segs = tallySegments(
    { current: 3, dueSoon: 1, overdue: 2, total: 6, next: null },
    { current: "Ready", missingOrExpired: "Not ready" },
  );
  assert.deepEqual(
    segs.map((s) => [s.label, s.count, s.color]),
    [
      ["Ready", 3, METER_COLORS.good],
      ["Due soon", 1, METER_COLORS.due],
      ["Not ready", 2, METER_COLORS.missing],
    ],
  );
});
