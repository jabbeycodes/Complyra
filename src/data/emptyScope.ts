/**
 * T629/T630 — one rule for what an empty list says.
 *
 * A list can be empty for three different reasons, and each must read
 * differently (sim empty-states journey, 2026-12-21):
 *   1. filtered-empty: the viewer's scope HAS items, the filters hide them.
 *      Say which filters are on, how many items they hide, and offer
 *      "Clear filters". Never "yet" / "Start the first…", never a check.
 *   2. true-empty: nothing in the viewer's whole scope. Plain words; an
 *      all-clear check only where an empty list really is good news
 *      (nothing waiting for review).
 *   3. loading: handled by the page (Empty `loading`), never as 1 or 2.
 */

export type EmptyMark = "check" | "quiet" | "none";

export interface ScopedEmpty {
  title: string;
  text: string;
  /** True when filters hide items: the page offers "Clear filters". */
  filtered: boolean;
  mark: EmptyMark;
}

/** Plain-words list of active filters, e.g. `Maple House · search "fire"`. */
export function activeFilterSummary(filters: Array<string | null | undefined | false>): string {
  return filters.filter((value): value is string => Boolean(value)).join(" · ");
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export interface RequirementEmptyInput {
  /** "Requirements", "Review queue", "Audit center", or a category name. */
  page: string;
  /** Labels of the filters that are on (empty when none are). */
  filters: string[];
  /** Items in the viewer's scope for this page with every filter cleared. */
  inScope: number;
  /** T657: which homes the count covers (scopeHomesText). */
  scope?: string;
}

/**
 * T657: the same page shows different hidden counts to different people (a
 * program manager's two homes against the whole agency). Naming the homes
 * beside the count says why, on a phone and on a desktop alike.
 */
export function scopeHomesText(homes: number, agencyWide: boolean): string {
  if (agencyWide) return "the whole agency";
  return homes === 0 ? "no homes assigned" : `the ${homes === 1 ? "1 home" : `${homes} homes`} you can see`;
}

export function requirementListEmpty({ page, filters, inScope, scope }: RequirementEmptyInput): ScopedEmpty {
  const review = page === "Review queue";
  const audit = page === "Audit center";
  const noun = review
    ? (n: number) => plural(n, "item waiting for review", "items waiting for review")
    : (n: number) => plural(n, "requirement", "requirements");

  if (filters.length > 0 && inScope > 0) {
    return {
      title: review ? "Nothing waiting for review matches these filters" : "No requirements match these filters",
      text: `Showing only: ${activeFilterSummary(filters)}. ${noun(inScope)} in your scope${scope ? ` (${scope})` : ""} ${inScope === 1 ? "is" : "are"} outside these filters.`,
      filtered: true,
      mark: "quiet",
    };
  }
  if (review) {
    return {
      title: "Nothing is waiting for review",
      text: "No requirement in your scope has evidence waiting for a reviewer. New submissions appear here.",
      filtered: false,
      mark: "check",
    };
  }
  if (audit) {
    return {
      title: "No requirements in your scope",
      text: "There is nothing on the register to audit yet.",
      filtered: false,
      mark: "quiet",
    };
  }
  if (page === "Requirements") {
    return {
      title: "No requirements yet",
      text: "No requirements are on Individuals' records or program sites in your scope.",
      filtered: false,
      mark: "quiet",
    };
  }
  return {
    title: `No ${page} requirements`,
    text: `No ${page} requirements are on records in your scope.`,
    filtered: false,
    mark: "quiet",
  };
}
