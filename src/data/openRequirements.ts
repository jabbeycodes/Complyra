import { can } from "./status";
import type { SessionUser } from "./types";

/**
 * T827 (and T242): the Staff page's Open requirements count.
 *
 * Requirements belong to Individuals' records, and HR stays out of care
 * records (permissions.ts: the HR template has no individuals.view). Such a
 * viewer gets null, and the page leaves the column out instead of repeating
 * a refusal on every row.
 *
 * `visible` is the register the viewer can already open, so a count is the
 * number of open rows they would find there.
 */
export function openRequirementCounts(
  session: SessionUser,
  visible: readonly { owner: string; status: string }[],
): ((owner: string) => number) | null {
  if (!can(session, "individuals.view")) return null;
  const open = new Map<string, number>();
  for (const row of visible) {
    if (row.status !== "Compliant") open.set(row.owner, (open.get(row.owner) ?? 0) + 1);
  }
  return (owner) => open.get(owner) ?? 0;
}
