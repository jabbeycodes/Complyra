import assert from "node:assert/strict";
import { test } from "node:test";
import { computeComplianceScore } from "../data/complianceScore";
import { scoreQaAudit, type QaAuditItemState } from "../data/qaAudit";
import { complianceScoreSlices, dmhReadinessSlices, qaScoreSlices } from "./scoreSlices";
import { METER_COLORS, meterArcs } from "./meterTones";

const counts = (rows: { key: string; count: number }[]) => Object.fromEntries(rows.map((row) => [row.key, row.count]));

test("audit slices account for every record the score checked, one missing included", () => {
  const score = computeComplianceScore({
    siteId: "s1",
    requirements: [...Array(120).fill("ok"), "overdue"],
    certificates: ["ok", "expiring"],
    checklists: ["submitted", "due"],
    training: ["complete"],
    medications: ["ok"],
  });
  const slices = complianceScoreSlices(score);
  assert.deepEqual(counts(slices), { good: 124, partial: 2, bad: 1 });
  assert.equal(slices.reduce((sum, row) => sum + row.count, 0), score.factCount);
  const missing = meterArcs(slices, score.factCount, 257, 9, 2.5).find((arc) => arc.key === "bad");
  assert.ok(missing && missing.dash > 0, "one missing record is still drawn");
  assert.equal(missing.color, METER_COLORS.missing);
});

test("DMH slices leave unevaluated checks out, as the percent does", () => {
  assert.deepEqual(counts(dmhReadinessSlices({ met: 9, "at-risk": 2, unmet: 1, unknown: 4 })), {
    met: 9,
    "at-risk": 2,
    unmet: 1,
  });
});

test("QA slices divide the same answered items as the score", () => {
  const item = (key: string, result: "yes" | "no" | null) => ({ key, itemId: key, result }) as QaAuditItemState;
  const score = scoreQaAudit([item("a", "yes"), item("b", "yes"), item("c", "yes"), item("d", "no"), item("e", null)]);
  const slices = qaScoreSlices(score);
  assert.deepEqual(counts(slices), { pass: 3, fail: 1 });
  assert.equal(Math.round((slices[0].count / (slices[0].count + slices[1].count)) * 100), score.pct);
});
