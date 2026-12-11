import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadinessResult } from "../../data/hr";
import {
  personalComplianceSegments,
  readinessStatusLabel,
  summarizePersonalCompliance,
  teamAttention,
  teamAttentionText,
  teamComplianceSummary,
} from "./personalCompliance";

function result(
  id: string,
  status: ReadinessResult["status"],
  dueOn: string | null = null,
): ReadinessResult {
  return {
    requirement: {
      id,
      agencyId: "agency-1",
      key: id,
      label: `Requirement ${id}`,
      kind: "certificate",
      dueEveryDays: null,
      requiredRoleKeys: [],
      active: true,
    },
    status,
    evidenceNote: null,
    dueOn,
  };
}

test("summary counts each status and computes percent current", () => {
  const summary = summarizePersonalCompliance([
    result("a", "complete", "2027-06-01"),
    result("b", "complete", null),
    result("c", "complete", "2027-01-15"),
    result("d", "due_soon", "2026-11-10"),
    result("e", "missing_or_expired", "2026-09-01"),
  ]);
  assert.equal(summary.total, 5);
  assert.equal(summary.current, 3);
  assert.equal(summary.dueSoon, 1);
  assert.equal(summary.missingOrExpired, 1);
  assert.equal(summary.percentCurrent, 60);
  assert.equal(summary.attentionCount, 2);
});

test("attention order: missing/expired first (earliest due first), then due soon", () => {
  const summary = summarizePersonalCompliance([
    result("soon-late", "due_soon", "2026-11-20"),
    result("missing-later", "missing_or_expired", "2026-10-01"),
    result("ok", "complete", "2027-05-01"),
    result("soon-early", "due_soon", "2026-11-05"),
    result("missing-nofile", "missing_or_expired", null),
    result("missing-earlier", "missing_or_expired", "2026-08-15"),
  ]);
  assert.deepEqual(
    summary.attention.map((i) => i.requirement.id),
    ["missing-nofile", "missing-earlier", "missing-later", "soon-early", "soon-late"],
  );
});

test("empty roll-up: zero totals, percent reads 100, no attention", () => {
  const summary = summarizePersonalCompliance([]);
  assert.equal(summary.total, 0);
  assert.equal(summary.current, 0);
  assert.equal(summary.percentCurrent, 100);
  assert.equal(summary.attentionCount, 0);
  assert.deepEqual(summary.attention, []);
});

test("segments carry the donut's labels, order, and counts", () => {
  const summary = summarizePersonalCompliance([
    result("a", "complete"),
    result("b", "due_soon", "2026-11-01"),
    result("c", "missing_or_expired"),
    result("d", "missing_or_expired"),
  ]);
  const segments = personalComplianceSegments(summary);
  assert.deepEqual(
    segments.map((s) => [s.label, s.count]),
    [
      ["Current", 1],
      ["Due soon", 1],
      ["Missing or expired", 2],
    ],
  );
});

test("status labels are text, never color alone", () => {
  assert.equal(readinessStatusLabel("complete"), "Current");
  assert.equal(readinessStatusLabel("due_soon"), "Due soon");
  assert.equal(readinessStatusLabel("missing_or_expired"), "Missing or expired");
});

test("team summary: missing/expired drives attention; due-soon-only counts current", () => {
  const summary = teamComplianceSummary([
    [result("a", "complete")],
    [result("b", "due_soon", "2026-11-01")], // due soon only → current
    [result("c", "missing_or_expired")], // → attention
    [], // no applicable requirements → current
    [result("d", "complete"), result("e", "missing_or_expired", "2026-01-01")],
  ]);
  assert.equal(summary.total, 5);
  assert.equal(summary.fullyCurrent, 2);
  assert.equal(summary.unassessed, 1);
  assert.equal(summary.needAttention, 2);
  assert.equal(summary.fullyCurrent + summary.needAttention + summary.unassessed, summary.total);
});

test("team summary: nobody assigned means zero totals", () => {
  assert.deepEqual(teamComplianceSummary([]), {
    total: 0,
    fullyCurrent: 0,
    needAttention: 0,
    unassessed: 0,
  });
});

// T169 (partner QA, 2026-12-10): Team Compliance said "9 staff members
// need attention" beside "17 of 17 NOT READY". The 9 came from the
// requirement roll-up alone (missing/expired or due-soon rows) while
// NOT READY came from the verdict, which also reads the New Hire Binder
// and the "not assessed" rule. Both now come from the same verdicts.
test("need attention and NOT READY come from one population and definition (T169)", () => {
  const verdicts = new Map([
    // NOT READY on the requirement roll-up.
    ["s1", { verdict: "not_ready" as const, requirements: [result("a", "missing_or_expired")] }],
    // NOT READY on the binder only: every requirement current. The old
    // header count missed this person.
    ["s2", { verdict: "not_ready" as const, requirements: [result("a", "complete")] }],
    // NOT READY because nothing is assessed (no requirement rows at all).
    ["s3", { verdict: "not_ready" as const, requirements: [] }],
    // READY, but a requirement is due soon: needs attention, not NOT READY.
    ["s4", { verdict: "ready" as const, requirements: [result("a", "due_soon")] }],
    // READY and current.
    ["s5", { verdict: "ready" as const, requirements: [result("a", "complete")] }],
  ]);
  const ids = ["s1", "s2", "s3", "s4", "s5"];
  const a = teamAttention(ids, verdicts);
  assert.deepEqual(a, { total: 5, assessed: 5, ready: 2, notReady: 3, dueSoon: 1, needAttention: 4 });
  // The old rule (requirement rows only) gave 2 here — s1 and s4 — beside
  // "3 of 5 NOT READY": a count smaller than its own subset.
  const oldRule = ids.filter((id) =>
    verdicts.get(id)!.requirements.some((r) => r.status === "missing_or_expired" || r.status === "due_soon"),
  ).length;
  assert.equal(oldRule, 2);
  assert.ok(a.needAttention >= a.notReady, "need attention always includes every NOT READY staff member");
  assert.ok(a.needAttention <= a.total, "need attention never exceeds the population");
  assert.equal(
    teamAttentionText(a),
    "3 of 5 NOT READY to work · 1 READY with a requirement due soon. 4 of 5 need attention (NOT READY, or READY with a requirement due soon).",
  );

  // The partner-QA shape: everyone NOT READY → need attention is everyone.
  const all = new Map(Array.from({ length: 17 }, (_, i) => [
    `x${i}`,
    { verdict: "not_ready" as const, requirements: i < 9 ? [result("a", "missing_or_expired")] : [result("a", "complete")] },
  ]));
  const qa = teamAttention([...all.keys()], all);
  assert.equal(qa.notReady, 17);
  assert.equal(qa.needAttention, 17);
  assert.match(teamAttentionText(qa), /^17 of 17 NOT READY to work\. 17 of 17 need attention/);

  // Duplicated ids and staff whose verdict has not loaded count once / not at all.
  const partial = teamAttention(["s5", "s5", "missing"], verdicts);
  assert.equal(partial.total, 2);
  assert.equal(partial.assessed, 1);
  assert.equal(teamAttentionText(partial), "0 of 2 NOT READY to work. Nobody needs attention.");
});
