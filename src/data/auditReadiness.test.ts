/**
 * auditReadiness.test.ts — readiness checklist logic: item statuses,
 * readiness % math (unknowns excluded), unknown rule names, and the
 * category grouping.
 *
 * Run: node --import tsx --test src/data/auditReadiness.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHECK_RULES,
  evaluateReadiness,
  readinessByCategory,
  readinessCounts,
  readinessSummary,
  type ReadinessEvidence,
} from "./auditReadiness";
import { DMH_REQUIREMENTS } from "./dmhRequirements";
import { failedReadinessSources, type ReadinessSources } from "./readinessEvidence";

const pct = (rows: Parameters<typeof readinessSummary>[0]) => readinessSummary(rows, 0).percent;

const NOW = new Date("2026-09-14T12:00:00Z");

function evidence(overrides: Partial<ReadinessEvidence> = {}): ReadinessEvidence {
  return {
    providerCertificate: null,
    administrator: null,
    staffSources: null,
    backgroundChecks: null,
    personnelRecords: null,
    medAideScope: null,
    incidents: null,
    correctiveActions: [],
    pocSurveyExitOn: null,
    pocSubmittedOn: null,
    pocFinalCorrectionOn: null,
    ...overrides,
  };
}

test("readiness: every requirement's checkRule is implemented", () => {
  const missing = DMH_REQUIREMENTS.filter((item) => !CHECK_RULES[item.checkRule]);
  assert.deepEqual(
    missing.map((item) => item.id),
    [],
    "all checkRules resolve to a checker",
  );
});

test("readiness: empty evidence evaluates to unknown, % is null (never fake)", () => {
  const results = evaluateReadiness(evidence(), DMH_REQUIREMENTS, NOW);
  assert.ok(results.every((row) => row.status === "unknown"));
  assert.equal(pct(results), null);
});

test("readiness: % counts met over evaluated only", () => {
  const results = evaluateReadiness(
    evidence({
      providerCertificate: { issuedOn: "2026-01-01", expiresOn: "2028-01-01", recertificationSubmittedOn: null },
      administrator: { degreeOnFile: true, ddSupervisoryYears: 3, qmrpBackupNamed: true },
    }),
    DMH_REQUIREMENTS,
    NOW,
  );
  const counts = readinessCounts(results);
  // providerCertificateCurrent=met, recertificationFiledOnTime=met (window not open),
  // certificationPeriodTwoYears=met, administratorQualified=met.
  assert.equal(counts.met, 4);
  assert.equal(counts.unknown, DMH_REQUIREMENTS.length - 4);
  assert.equal(pct(results), 100);
});

test("readiness: unmet items drag the % down", () => {
  const results = evaluateReadiness(
    evidence({
      providerCertificate: { issuedOn: null, expiresOn: "2026-08-01", recertificationSubmittedOn: null },
    }),
    DMH_REQUIREMENTS,
    NOW,
  );
  const byId = Object.fromEntries(results.map((row) => [row.requirement.id, row]));
  assert.equal(byId["provider-certification-olc"].status, "unmet");
  assert.equal(byId["recertification-filed-60-days"].status, "unmet");
  assert.equal(pct(results), 0);
});

test("readiness: expiring certificate is at-risk, not unmet", () => {
  const results = evaluateReadiness(
    evidence({
      providerCertificate: { issuedOn: null, expiresOn: "2026-10-14", recertificationSubmittedOn: null },
    }),
    DMH_REQUIREMENTS,
    NOW,
  );
  const byId = Object.fromEntries(results.map((row) => [row.requirement.id, row]));
  assert.equal(byId["provider-certification-olc"].status, "at-risk");
  // 60-day filing rule: 30d remaining, no application -> unmet.
  assert.equal(byId["recertification-filed-60-days"].status, "unmet");
});

test("readiness: FCSR rule enforces the 15-day window for post-2009 hires", () => {
  const staff = { userId: "u1", name: "Ava", hireDate: "2026-01-10", fcsrAppliedOn: "2026-01-20" };
  const ok = evaluateReadiness(evidence({ backgroundChecks: [staff] }), DMH_REQUIREMENTS, NOW);
  assert.equal(
    ok.find((row) => row.requirement.id === "fcsr-background-check")!.status,
    "met",
  );
  const late = evaluateReadiness(
    evidence({ backgroundChecks: [{ ...staff, fcsrAppliedOn: "2026-02-10" }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    late.find((row) => row.requirement.id === "fcsr-background-check")!.status,
    "unmet",
  );
  // Pre-2009 hire is out of scope -> unknown, not unmet.
  const old = evaluateReadiness(
    evidence({ backgroundChecks: [{ ...staff, hireDate: "2005-03-01", fcsrAppliedOn: null }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    old.find((row) => row.requirement.id === "fcsr-background-check")!.status,
    "unknown",
  );
});

test("readiness: med-aide scope rule is an absolute prohibition (no RN-delegation exception)", () => {
  const aide = { userId: "u1", name: "Ben", administersInsulinOrTubeFeeds: true as boolean | null };
  // The verified rule (9 CSR 45-3.070(1)) does not permit medication aides to
  // administer insulin or tube-feeding medications. The RN-delegation
  // exception was never verified, so it cannot make this compliant.
  const results = evaluateReadiness(evidence({ medAideScope: [aide] }), DMH_REQUIREMENTS, NOW);
  assert.equal(
    results.find((row) => row.requirement.id === "med-aide-scope-limits")!.status,
    "unmet",
  );
  const clean = evaluateReadiness(
    evidence({ medAideScope: [{ ...aide, administersInsulinOrTubeFeeds: false }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    clean.find((row) => row.requirement.id === "med-aide-scope-limits")!.status,
    "met",
  );
});

test("readiness: incident timelines — critical same-day, standard next-business-day", () => {
  const critical = {
    id: "i1",
    severity: "critical" as const,
    occurredOn: "2026-09-14",
    reportedOn: "2026-09-14",
    parentGuardianNotifiedOn: "2026-09-14",
    followupOn: null,
  };
  const met = evaluateReadiness(evidence({ incidents: [critical] }), DMH_REQUIREMENTS, NOW);
  assert.equal(
    met.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "met",
  );
  const lateCritical = evaluateReadiness(
    evidence({
      incidents: [{ ...critical, reportedOn: "2026-09-15", parentGuardianNotifiedOn: null }],
    }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    lateCritical.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "unmet",
  );
});

test("readiness: standard incidents use real next-business-day deadlines", () => {
  const standard = {
    id: "i2",
    severity: "standard" as const,
    occurredOn: "2026-09-11", // Friday
    reportedOn: "2026-09-12", // Saturday — within the Monday deadline
    parentGuardianNotifiedOn: null,
    followupOn: null,
  };
  // Friday occurrence, filed Saturday: next business day is Monday 2026-09-14.
  const onTime = evaluateReadiness(evidence({ incidents: [standard] }), DMH_REQUIREMENTS, NOW);
  assert.equal(
    onTime.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "met",
  );
  // Filed Tuesday: past the Monday deadline.
  const late = evaluateReadiness(
    evidence({ incidents: [{ ...standard, reportedOn: "2026-09-15" }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    late.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "unmet",
  );
  // Sunday occurrence is due Monday.
  const sunday = evaluateReadiness(
    evidence({ incidents: [{ ...standard, occurredOn: "2026-09-13", reportedOn: "2026-09-14" }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    sunday.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "met",
  );
  // Saturday occurrence filed Tuesday is PAST Monday's deadline. The old
  // 3-calendar-day approximation wrongly called this on time.
  const weekendLate = evaluateReadiness(
    evidence({ incidents: [{ ...standard, occurredOn: "2026-09-12", reportedOn: "2026-09-15" }] }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    weekendLate.find((row) => row.requirement.id === "event-reporting-timelines")!.status,
    "unmet",
  );
});

test("readiness: POC 180-day window enforced", () => {
  const inFlight = evaluateReadiness(
    evidence({ pocSurveyExitOn: "2026-09-01", pocSubmittedOn: "2026-09-10", pocFinalCorrectionOn: null }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    inFlight.find((row) => row.requirement.id === "plan-of-correction")!.status,
    "met",
  );
  const blown = evaluateReadiness(
    evidence({ pocSurveyExitOn: "2026-01-01", pocSubmittedOn: "2026-02-01", pocFinalCorrectionOn: null }),
    DMH_REQUIREMENTS,
    NOW,
  );
  assert.equal(
    blown.find((row) => row.requirement.id === "plan-of-correction")!.status,
    "unmet",
  );
});

test("readiness: unknown checkRule names evaluate to unknown, never met", () => {
  const results = evaluateReadiness(
    evidence(),
    [
      {
        id: "future-item",
        title: "Future",
        category: "training",
        evidence: "TBD",
        checkRule: "notImplementedYet",
        cite: "9 CSR 99-9.999",
        verified: true,
      },
    ],
    NOW,
  );
  assert.equal(results[0].status, "unknown");
  assert.equal(pct(results), null);
});

test("readiness: category grouping covers every requirement once", () => {
  const results = evaluateReadiness(evidence(), DMH_REQUIREMENTS, NOW);
  const grouped = readinessByCategory(results);
  const seen = grouped.flatMap((group) => group.items.map((row) => row.requirement.id));
  assert.deepEqual([...seen].sort(), DMH_REQUIREMENTS.map((item) => item.id).sort());
  for (const group of grouped) {
    assert.ok(group.items.length > 0, `category ${group.key} is not empty`);
  }
});

/* ---- C1: missing evidence never reads as a pass ---- */

const byId = (e: ReadinessEvidence) =>
  Object.fromEntries(evaluateReadiness(e, DMH_REQUIREMENTS, NOW).map((row) => [row.requirement.id, row]));
const action = (over: Record<string, unknown> = {}) =>
  ({ id: "a1", agencyId: "ag", title: "Fix", description: "", assignedToUserId: "u1", assignedToName: "Ava", dueOn: "2026-12-01", storedStatus: "open", linkedRiskId: null, linkedRiskSource: null, siteId: null, qaAuditId: null, createdByUserId: "u1", createdAt: "2026-09-01T00:00:00Z", resolvedAt: null, ...over }) as ReadinessEvidence["correctiveActions"][number];

test("C1: one healthy corrective action never shows a percentage", () => {
  const rows = evaluateReadiness(evidence({ correctiveActions: [action()] }), DMH_REQUIREMENTS, NOW);
  const summary = readinessSummary(rows, 75);
  assert.equal(summary.percent, null);
  assert.equal(summary.evaluated, 1);
  assert.equal(summary.total, DMH_REQUIREMENTS.length);
});

test("C1: the percentage shows exactly at the agency threshold", () => {
  const rows = evaluateReadiness(evidence({ correctiveActions: [action()] }), DMH_REQUIREMENTS, NOW);
  const twelve = rows.map((r, i) => ({ ...r, status: (i < 9 ? "met" : i < 12 ? "unmet" : "unknown") as typeof r.status }));
  assert.deepEqual(readinessSummary(twelve, 75), { percent: 75, evaluated: 12, total: 16, coveragePercent: 75 });
  assert.equal(readinessSummary(twelve.map((r, i) => (i === 11 ? { ...r, status: "unknown" as const } : r)), 75).percent, null);
  assert.equal(readinessSummary([], 75).percent, null);
});

test("C1: an open corrective action with no due date is unmet", () =>
  assert.equal(byId(evidence({ correctiveActions: [action({ dueOn: null })] }))["corrective-action-tracking"].status, "unmet"));

test("C1: an unrecorded insulin/tube-feed fact is not evaluated", () =>
  assert.equal(byId(evidence({ medAideScope: [{ userId: "u1", name: "Ben", administersInsulinOrTubeFeeds: null }] }))["med-aide-scope-limits"].status, "unknown"));

test("C1: the two-year period checks the span, not the expiry", () => {
  const cert = (issuedOn: string | null) => byId(evidence({ providerCertificate: { issuedOn, expiresOn: "2028-01-01", recertificationSubmittedOn: null } }))["certification-period-two-years"].status;
  assert.equal(cert(null), "unknown");
  assert.equal(cert("2026-01-01"), "met");
  assert.equal(cert("2027-01-01"), "unmet");
});

test("C1: event reports on file state a count and stay not evaluated", () => {
  const s: ReadinessSources = { ...failedReadinessSources(), eventReports: { state: "ok", count: 3 } };
  const row = byId(evidence({ staffSources: s }))["event-reporting-timelines"];
  assert.equal(row.status, "unknown");
  assert.match(row.detail, /3 event reports on file/);
});

test("C1: an agency with known gaps gets the exact result", () => {
  const rec = (userId: string, recordKey: string, recordedOn: string, expiresOn: string | null) => ({ userId, recordKey, recordedOn, expiresOn });
  const req = (id: string, kind: "certificate" | "training", key: string, dueEveryDays: number) =>
    ({ id: key, label: key, kind, key, recordKeys: [], dmhRequirementId: id, dueEveryDays, requiredRoleKeys: [] });
  const rows = byId(evidence({
    correctiveActions: [action()],
    staffSources: {
      staff: [{ userId: "u1", name: "Ava", roleKey: "dsp" }, { userId: "u2", name: "Ben", roleKey: "dsp" }],
      requirements: [
        req("first-aid-cpr-biennial", "certificate", "CPR", 730),
        req("abuse-neglect-training-annual", "training", "abuse", 365),
        req("hipaa-training-annual", "training", "hipaa", 365),
        req("event-reporting-training", "training", "ger", 365),
      ],
      certificates: { state: "ok", records: [rec("u1", "CPR", "2026-01-01", "2027-12-01"), rec("u2", "CPR", "2022-01-01", "2024-01-01")] },
      trainings: { state: "ok", records: [
        rec("u1", "abuse", "2026-06-01", null), rec("u2", "abuse", "2026-06-01", null),
        rec("u1", "hipaa", "2026-06-01", null),
        rec("u1", "ger", "2025-10-01", null), rec("u2", "ger", "2026-06-01", null),
      ] },
      eventReports: { state: "ok", count: 0 },
    },
  }));
  const evaluated = Object.fromEntries(Object.entries(rows).filter(([, r]) => r.status !== "unknown").map(([k, r]) => [k, r.status]));
  assert.deepEqual(evaluated, {
    "first-aid-cpr-biennial": "unmet",
    "abuse-neglect-training-annual": "met",
    "event-reporting-training": "at-risk",
    "corrective-action-tracking": "met",
  });
  const summary = readinessSummary(Object.values(rows), 75);
  assert.deepEqual([summary.evaluated, summary.percent], [4, null]);
});

test("C1: a missing FCSR date is not evaluated, but a late one is still unmet", () => {
  const staff = (userId: string, fcsrAppliedOn: string | null) => ({ userId, name: userId, hireDate: "2026-01-10", fcsrAppliedOn });
  const status = (...rows: ReturnType<typeof staff>[]) => byId(evidence({ backgroundChecks: rows }))["fcsr-background-check"].status;
  assert.equal(status(staff("a", null), staff("b", "2026-01-12")), "unknown");
  assert.equal(status(staff("a", null), staff("b", "2026-03-01")), "unmet");
});
