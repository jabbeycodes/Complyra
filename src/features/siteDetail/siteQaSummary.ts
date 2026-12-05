import type { QaAudit, QaAuditItemState } from "../../data/qaAudit";

export function latestSiteQaReviews(reviews: readonly QaAudit[]) {
  const ordered = [...reviews].sort((a, b) =>
    b.year - a.year ||
    b.quarter - a.quarter ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.id.localeCompare(a.id),
  );
  return {
    open: ordered.find((review) => review.status !== "finalized"),
    finalized: ordered.find((review) => review.status === "finalized"),
  };
}

export function siteQaProgress(items: readonly Pick<QaAuditItemState, "result" | "status">[]): string {
  const decided = items.filter(
    (item) => item.result !== null || item.status === "scored" || item.status === "resolved",
  ).length;
  return `In progress · ${decided} of ${items.length} decided`;
}
