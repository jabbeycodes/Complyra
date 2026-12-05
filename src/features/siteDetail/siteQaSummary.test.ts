import assert from "node:assert/strict";
import { test } from "node:test";
import type { QaAudit, QaAuditItemState } from "../../data/qaAudit";
import { latestSiteQaReviews, siteQaProgress } from "./siteQaSummary";

function review(id: string, quarter: QaAudit["quarter"], status: QaAudit["status"]): QaAudit {
  return {
    id,
    agencyId: "agency",
    siteId: "site",
    year: 2026,
    quarter,
    status,
    auditorId: null,
    auditorName: null,
    auditorSignatureName: null,
    auditorSignatureMark: null,
    signedAt: null,
    score: null,
    createdAt: "2026-12-04T12:00:00Z",
    updatedAt: "2026-12-04T12:00:00Z",
  };
}

test("picks the latest open and finalized quarters from unsorted history", () => {
  const oldOpen = review("old-open", 1, "draft");
  const latestOpen = review("latest-open", 4, "in_progress");
  const oldFinalized = review("old-finalized", 2, "finalized");
  const latestFinalized = review("latest-finalized", 3, "finalized");
  const rows = [oldOpen, oldFinalized, latestOpen, latestFinalized];

  assert.deepEqual(latestSiteQaReviews(rows), { open: latestOpen, finalized: latestFinalized });
  assert.deepEqual(latestSiteQaReviews([...rows].reverse()), latestSiteQaReviews(rows));
});

test("counts decided items and uses the review's actual item total", () => {
  const items: Pick<QaAuditItemState, "result" | "status">[] = Array.from(
    { length: 51 },
    () => ({ result: null, status: "pending" }),
  );
  items.push(
    { result: "yes", status: "scored" },
    { result: "na", status: "scored" },
    { result: "no", status: "disputed" },
  );
  assert.equal(siteQaProgress(items), "In progress · 3 of 54 decided");
});
