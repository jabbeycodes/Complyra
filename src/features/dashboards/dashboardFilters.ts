/**
 * dashboardFilters.ts — the dashboards' filters and the numbers every
 * chart, tile and named list reads. One pool in, one filter, so a tile, a
 * chart segment and the list it drills into can never disagree.
 *
 * Filters are instant and predictable: every filter narrows the same pool,
 * an empty filter means "all", and Clear resets everything.
 */
import {
  byUrgency,
  WORK_STATUS_RANK,
  type WorkItem,
  type WorkStatus,
  type WorkType,
} from "./workItems";

export type TimeWindow = "any" | "7" | "30" | "90";

export const TIME_WINDOW_LABELS: Record<TimeWindow, string> = {
  any: "Any time",
  "7": "Due within 7 days",
  "30": "Due within 30 days",
  "90": "Due within 90 days",
};

export interface DashboardFilterState {
  /** One house, or null for every house in scope. */
  houseId: string | null;
  /** Program manager view: one house manager's houses, or null. */
  managerId: string | null;
  /** Person name search (Individuals and staff). */
  person: string;
  /** The one Individual chosen (person then only shows their label), or null for a typed search. */
  individualId: string | null;
  /** The one staff member chosen, or null. Never set together with individualId. */
  staffId: string | null;
  /** Item types; empty = every type. */
  types: WorkType[];
  /** Statuses; empty = every status. */
  statuses: WorkStatus[];
  window: TimeWindow;
}

export const EMPTY_FILTERS: DashboardFilterState = {
  houseId: null,
  managerId: null,
  person: "",
  individualId: null,
  staffId: null,
  types: [],
  statuses: [],
  window: "any",
};

export function filtersActive(f: DashboardFilterState): number {
  return (
    (f.houseId ? 1 : 0) +
    (f.managerId ? 1 : 0) +
    (f.person.trim() ? 1 : 0) +
    (f.types.length ? 1 : 0) +
    (f.statuses.length ? 1 : 0) +
    (f.window !== "any" ? 1 : 0)
  );
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** "mor" finds "Alex Morgan"; "alex mor" finds it too. */
export function personMatches(name: string, query: string): boolean {
  const q = normalize(query);
  if (!q) return true;
  const n = normalize(name);
  if (n.includes(q)) return true;
  const words = n.split(" ");
  return q.split(" ").every((part) => words.some((w) => w.startsWith(part)));
}

/** Is the item inside the time window? Already-overdue work always is. */
export function inWindow(item: WorkItem, window: TimeWindow, today: string): boolean {
  if (window === "any") return true;
  if (item.status === "overdue" || item.status === "missing") return true;
  if (!item.dueOn) return item.status === "dueSoon";
  return item.dueOn <= addDaysIso(today, Number(window));
}

export function applyFilters(
  items: WorkItem[],
  f: DashboardFilterState,
  today: string,
  managerHouses?: ReadonlyMap<string, ReadonlySet<string>>,
): WorkItem[] {
  const managerSet = f.managerId ? managerHouses?.get(f.managerId) : undefined;
  return items.filter(
    (item) =>
      (!f.houseId || item.siteId === f.houseId) &&
      (!f.managerId || (item.siteId != null && Boolean(managerSet?.has(item.siteId)))) &&
      (f.individualId
        ? item.subject.kind === "individual" && item.subject.id === f.individualId
        : f.staffId
          ? item.subject.kind === "staff" && item.subject.id === f.staffId
          : personMatches(item.subject.name, f.person)) &&
      (!f.types.length || f.types.includes(item.type)) &&
      (!f.statuses.length || f.statuses.includes(item.status)) &&
      inWindow(item, f.window, today),
  );
}

export type StatusCounts = Record<WorkStatus, number> & { total: number; open: number };

export function statusCounts(items: WorkItem[]): StatusCounts {
  const c: StatusCounts = { overdue: 0, missing: 0, dueSoon: 0, upcoming: 0, complete: 0, total: 0, open: 0 };
  for (const item of items) {
    c[item.status] += 1;
    c.total += 1;
    if (item.status !== "complete") c.open += 1;
  }
  return c;
}

export interface HouseRow {
  siteId: string;
  name: string;
  counts: StatusCounts;
}

/** Per-house status counts, worst house first (overdue + missing, then due soon). */
export function byHouse(items: WorkItem[], sites: { id: string; name: string }[]): HouseRow[] {
  return sites
    .map((site) => ({
      siteId: site.id,
      name: site.name,
      counts: statusCounts(items.filter((i) => i.siteId === site.id)),
    }))
    .sort(
      (a, b) =>
        b.counts.overdue + b.counts.missing - (a.counts.overdue + a.counts.missing) ||
        b.counts.dueSoon - a.counts.dueSoon ||
        a.name.localeCompare(b.name),
    );
}

/** Open items per type, largest first (ranked bars, one hue). */
export function byType(items: WorkItem[]): { type: WorkType; open: number; overdue: number }[] {
  const map = new Map<WorkType, { type: WorkType; open: number; overdue: number }>();
  for (const item of items) {
    if (item.status === "complete") continue;
    const row = map.get(item.type) ?? { type: item.type, open: 0, overdue: 0 };
    row.open += 1;
    if (item.status === "overdue" || item.status === "missing") row.overdue += 1;
    map.set(item.type, row);
  }
  return [...map.values()].sort((a, b) => b.open - a.open || a.type.localeCompare(b.type));
}

export type TimelineBucket = "overdue" | "week1" | "week2" | "weeks34" | "later" | "undated";

export const TIMELINE_LABELS: Record<TimelineBucket, string> = {
  overdue: "Overdue now",
  week1: "This week",
  week2: "Next week",
  weeks34: "Weeks 3–4",
  later: "Later",
  undated: "No date",
};

/**
 * Open work by when it falls due — a forward look built from the items'
 * own due dates (no invented history). Overdue and missing items count
 * as "Overdue now".
 */
export function dueTimeline(items: WorkItem[], today: string): { bucket: TimelineBucket; count: number }[] {
  const counts: Record<TimelineBucket, number> = { overdue: 0, week1: 0, week2: 0, weeks34: 0, later: 0, undated: 0 };
  const w1 = addDaysIso(today, 6);
  const w2 = addDaysIso(today, 13);
  const w4 = addDaysIso(today, 27);
  for (const item of items) {
    if (item.status === "complete") continue;
    if (item.status === "overdue" || item.status === "missing") counts.overdue += 1;
    else if (!item.dueOn) counts.undated += 1;
    else if (item.dueOn < today) counts.overdue += 1;
    else if (item.dueOn <= w1) counts.week1 += 1;
    else if (item.dueOn <= w2) counts.week2 += 1;
    else if (item.dueOn <= w4) counts.weeks34 += 1;
    else counts.later += 1;
  }
  return (Object.keys(counts) as TimelineBucket[]).map((bucket) => ({ bucket, count: counts[bucket] }));
}

/** The window a timeline bucket drills into (the list filter it sets). */
export function timelineDrill(bucket: TimelineBucket): Partial<DashboardFilterState> {
  if (bucket === "overdue") return { statuses: ["overdue", "missing"], window: "any" };
  // A window alone keeps overdue work in, so "This week" listed all of it (T748).
  if (bucket === "week1") return { statuses: ["dueSoon", "upcoming"], window: "7" };
  if (bucket === "week2" || bucket === "weeks34") return { statuses: ["dueSoon", "upcoming"], window: "30" };
  if (bucket === "later") return { statuses: ["upcoming"], window: "any" };
  return { statuses: ["dueSoon"], window: "any" };
}

export interface PersonRow {
  key: string;
  kind: WorkItem["subject"]["kind"];
  name: string;
  siteName: string;
  overdue: number;
  dueSoon: number;
  upcoming: number;
  /** The person's most urgent item (the row drills there). */
  top: WorkItem;
}

/** People (and houses) with open work, most urgent first. */
export function peopleRanking(items: WorkItem[]): PersonRow[] {
  const map = new Map<string, PersonRow>();
  for (const item of [...items].sort(byUrgency)) {
    if (item.status === "complete") continue;
    const key = `${item.subject.kind}:${item.subject.id ?? item.subject.name}`;
    const row =
      map.get(key) ??
      ({
        key,
        kind: item.subject.kind,
        name: item.subject.name,
        siteName: item.siteName,
        overdue: 0,
        dueSoon: 0,
        upcoming: 0,
        top: item,
      } satisfies PersonRow);
    if (item.status === "overdue" || item.status === "missing") row.overdue += 1;
    else if (item.status === "dueSoon") row.dueSoon += 1;
    else row.upcoming += 1;
    map.set(key, row);
  }
  return [...map.values()].sort(
    (a, b) =>
      b.overdue - a.overdue ||
      b.dueSoon - a.dueSoon ||
      WORK_STATUS_RANK[a.top.status] - WORK_STATUS_RANK[b.top.status] ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Completions per week for the last `weeks` weeks, read from the register's
 * own completedAt dates. Returns null when no completion history exists in
 * scope — the chart is then left out rather than drawn from nothing.
 */
export function completionTrend(
  completedOn: (string | undefined | null)[],
  today: string,
  weeks = 8,
): { start: string; count: number }[] | null {
  const dates = completedOn.filter((d): d is string => Boolean(d)).map((d) => d.slice(0, 10));
  const first = addDaysIso(today, -(weeks * 7 - 1));
  const series = Array.from({ length: weeks }, (_, i) => ({ start: addDaysIso(first, i * 7), count: 0 }));
  let any = false;
  for (const date of dates) {
    if (date < first || date > today) continue;
    const [y, m, d] = date.split("-").map(Number);
    const [fy, fm, fd] = first.split("-").map(Number);
    const index = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(fy, fm - 1, fd)) / (7 * 86400000));
    if (index >= 0 && index < weeks) {
      series[index].count += 1;
      any = true;
    }
  }
  return any ? series : null;
}

/** Named list sections, each ranked by urgency. */
export function namedLists(items: WorkItem[]): {
  overdue: WorkItem[];
  dueSoon: WorkItem[];
  upcoming: WorkItem[];
} {
  const sorted = [...items].sort(byUrgency);
  return {
    overdue: sorted.filter((i) => i.status === "overdue" || i.status === "missing"),
    dueSoon: sorted.filter((i) => i.status === "dueSoon"),
    upcoming: sorted.filter((i) => i.status === "upcoming"),
  };
}
