/**
 * Mobile bottom navigation — the floating pill's destinations.
 *
 * The pill mirrors the tile gates: a destination renders only when the
 * role can use the surface behind it (the same rule the tile grid has
 * always followed). Home and More always render — Home is the shell
 * itself, and More carries whatever tiles the pill does not.
 *
 * Dashboard (founder order, 2026-12-09): the roles that have a Dashboard
 * page (PR #430 — roleDashboardKind) get it as its own tab, next to Home.
 * It is a page of the platform, not a shell view, so the caller says
 * whether the role can open it; roles without one keep the four-item dock.
 *
 * There is deliberately no "Meds" destination (founder directive,
 * 2026-10-31: medications live UNDER Health on mobile). Health is the
 * single door for health + medications; it rides the tile grid and the
 * More sheet like every other non-pill surface.
 */
import { checklistsTilePage, type MobileTile, type MobileTileId } from "./tiles";

export type BottomNavId = "home" | "dashboard" | "tasks" | "people" | "more";

export interface BottomNavItem {
  id: BottomNavId;
  label: string;
}

/** Tiles that have their own pill destination (so More does not repeat them). */
const PILL_TILES: Partial<Record<BottomNavId, MobileTileId>> = {
  tasks: "myTasks",
  people: "individuals",
};

/**
 * Pill destinations for this user, in display order:
 * Home · Dashboard · Tasks · People · More — minus any destination the
 * role cannot use. Never more than five; Home and More always render.
 * `dashboard` is whether the role can open the Dashboard page
 * (pageVisible(session, "Dashboard")).
 */
export function bottomNavItems(
  tiles: MobileTile[],
  { dashboard = false }: { dashboard?: boolean } = {},
): BottomNavItem[] {
  const ids = new Set(tiles.map((tile) => tile.id));
  const items: BottomNavItem[] = [{ id: "home", label: "Home" }];
  if (dashboard) items.push({ id: "dashboard", label: "Dashboard" });
  if (ids.has("myTasks")) items.push({ id: "tasks", label: "Tasks" });
  if (ids.has("individuals")) items.push({ id: "people", label: "People" });
  items.push({ id: "more", label: "More" });
  return items;
}

/** Tiles that live in the More sheet (everything the pill does not carry). */
export function moreSheetTiles(tiles: MobileTile[]): MobileTile[] {
  const carried = new Set(Object.values(PILL_TILES));
  return tiles.filter((tile) => !carried.has(tile.id));
}

/**
 * Whether the floating pill renders on a shell screen. Batches 28–30:
 * the pill must be present on EVERY screen of the mobile shell. It
 * used to drop on the MAR (batch 28), House Card, the home picker,
 * notifications, the per-person sections, and Your Shift — and while
 * the ISP form or a message thread was open — stranding users on a
 * lone "‹ Home" link with the primary destinations unmounted. The
 * rule is now unconditional; a future surface that truly cannot host
 * the pill must argue its case here, in the tests that pin this.
 */
export function shellBottomNavVisible(_input: {
  view: string;
  ispFormActive?: boolean;
  messagesInThread?: boolean;
}): boolean {
  return true;
}

const ACTIVE_BY_VIEW: Record<string, BottomNavId> = {
  home: "home",
  tasks: "tasks",
  people: "people",
  health: "people",
  spending: "people",
  careplans: "people",
  consents: "people",
  lifeevents: "people",
  // Medications live under Health (founder directive, 2026-10-31), and
  // Health belongs to People. House-level logs ride More.
  mar: "people",
  quicklog: "more",
  eventreports: "more",
  housecard: "more",
};

/**
 * The pill destination a shell screen belongs to (More for utility
 * screens). T671: Notifications opens from the bell, not from any pill
 * destination, so none is marked there; the bell itself is.
 */
export function activeBottomNavFor(view: string): BottomNavId | null {
  if (view === "notifications") return null;
  return ACTIVE_BY_VIEW[view] ?? "more";
}

const ACTIVE_BY_PAGE: Record<string, BottomNavId> = {
  Overview: "home",
  Dashboard: "dashboard",
  Individuals: "people",
  "Individual chart": "people",
  // T671: the pages the More sheet's tiles open.
  Staff: "more", // T718
  Appointments: "more",
  "Employee Hub": "more",
  "Weekly checklist": "more",
  "Checklist assignments": "more",
  "House Card": "more",
  "Report Library": "more",
  // T735: the document records. (The Binder Board is an Employee Hub tab.)
  Documents: "more",
  "Extraction review": "more", // F-541-1
  Acknowledgments: "more", // F-541-1
  "QA Review": "more",
  Messages: "more",
  "Event report": "more", // T789
};

/** The pill destination a full page belongs to; null when it has none. */
export function activeBottomNavForPage(page: string): BottomNavId | null {
  return ACTIVE_BY_PAGE[page] ?? null;
}

const TILE_BY_VIEW: Record<string, MobileTileId> = {
  isp: "ispData",
  health: "health",
  mar: "health",
  quicklog: "quickLog",
  eventreports: "eventReports",
  messages: "messages",
  scheduling: "scheduling",
  hub: "myHub",
  timeclock: "timeClock",
  housecard: "houseCard",
  reports: "reports",
  qa: "qaReview",
};

/** T671: the More row for the screen on view, so the sheet can mark it. */
export function currentTileFor(view: string): MobileTileId | null {
  return TILE_BY_VIEW[view] ?? null;
}

/** On every phone, so no tile offers them. */
const ALWAYS_OFFERED = new Set(["tasks", "notifications"]);
/** Screens about the person or the agency, or with a home choice of their own (Scheduling). */
const NOT_ABOUT_ONE_HOME = new Set([...ALWAYS_OFFERED, "messages", "hub", "timeclock", "scheduling", "reports"]);

/**
 * True when the phone shell can start on this screen before a home is
 * picked: it is not about one home, and the person's own tiles offer it.
 */
export function startsWithoutHome(view: string, tiles: readonly { id: MobileTileId }[]): boolean {
  if (!NOT_ABOUT_ONE_HOME.has(view)) return false;
  return ALWAYS_OFFERED.has(view) || tiles.some((tile) => tile.id === currentTileFor(view));
}

/**
 * Where a More row leads when it is tapped on a full page (Appointments, the
 * Employee Hub, …) instead of inside the phone shell: another full page, or
 * the shell opened on that screen. Every tile needs a line here, so a new
 * tile cannot be a row that does nothing.
 */
export type TileTarget = { page: string; hubTab?: string } | { view: string };

const TILE_TARGETS: Record<Exclude<MobileTileId, "checklists">, TileTarget> = {
  ispData: { view: "isp" },
  health: { view: "health" },
  quickLog: { view: "quicklog" },
  eventReports: { view: "eventreports" },
  messages: { view: "messages" },
  scheduling: { view: "scheduling" },
  timeClock: { view: "timeclock" },
  myHub: { view: "hub" },
  myTasks: { view: "tasks" },
  individuals: { view: "people" },
  appointments: { page: "Appointments" },
  houseCard: { view: "housecard" },
  reports: { view: "reports" },
  documents: { page: "Documents" },
  pcspReviews: { page: "Extraction review" },
  signatureSheets: { page: "Acknowledgments" },
  binderBoard: { page: "Employee Hub", hubTab: "binder-board" },
  qaReview: { view: "qa" },
  staff: { page: "Staff" },
};

export function tileTarget(id: MobileTileId, canPage: (page: string) => boolean): TileTarget {
  return id === "checklists" ? { page: checklistsTilePage(canPage) } : TILE_TARGETS[id];
}

const TILE_BY_PAGE: Record<string, MobileTileId | "settings"> = {
  Appointments: "appointments",
  Documents: "documents",
  "Extraction review": "pcspReviews",
  Acknowledgments: "signatureSheets",
  "Employee Hub": "myHub",
  "Weekly checklist": "checklists",
  "Checklist assignments": "checklists",
  "House Card": "houseCard",
  "Report Library": "reports",
  "QA Review": "qaReview",
  Messages: "messages",
  "Event report": "eventReports",
  Staff: "staff",
  // T661: Settings is a row of its own in the sheet, not a tile.
  Settings: "settings",
};

/** The More row for a full page, so the sheet can say "You are here". */
export function currentTileForPage(page: string, hubTab?: string): MobileTileId | "settings" | null {
  if (page === "Employee Hub" && hubTab === "binder-board") return "binderBoard";
  return TILE_BY_PAGE[page] ?? null;
}
