/**
 * T658: the rules for the phone shell's own addresses (PHONE_VIEW_SLUGS in
 * navigation/routes.ts): who may open one from a link, which screen "back"
 * goes to, and what the same link means on a computer.
 */
import { PHONE_PERSON_SLUGS, PHONE_VIEW_SLUGS, type Route } from "../../navigation/routes";

/** The tile that offers each screen. Tasks and notices are on every phone. */
const TILE_FOR_VIEW: Record<string, string> = {
  health: "health",
  mar: "health",
  timeclock: "timeClock",
  hub: "myHub",
  quicklog: "quickLog",
  eventreports: "eventReports",
  isp: "ispData",
  housecard: "houseCard",
  people: "individuals",
  qa: "qaReview",
  reports: "reports",
};
/** The tiles whose screens lead to each screen about one person. */
const TILES_FOR_PERSON_VIEW: Record<string, readonly string[]> = {
  spending: ["health", "quickLog"],
  careplans: ["health"],
  consents: ["health"],
  lifeevents: ["health"],
};
/** The same record on a computer: a section of the person's chart. */
const CHART_ANCHOR_FOR_VIEW: Record<string, string> = {
  spending: "chart-spending",
  careplans: "chart-care-plans",
  consents: "chart-consents",
  lifeevents: "chart-life-events",
};
const ALWAYS_OPEN = new Set(["tasks", "notifications"]);

type Viewer = {
  tiles: readonly string[];
  canSeeMeds: boolean;
  /** The screens about one person that this role may read. */
  personScreens?: readonly string[];
};

/** True when the person's own tiles offer the screen. */
export function phoneViewOffered(view: string, who: Viewer): boolean {
  if (ALWAYS_OPEN.has(view)) return true;
  if (view === "mar" && !who.canSeeMeds) return false;
  if (TILES_FOR_PERSON_VIEW[view]) {
    return Boolean(who.personScreens?.includes(view)) && TILES_FOR_PERSON_VIEW[view].some((tile) => who.tiles.includes(tile));
  }
  return who.tiles.includes(TILE_FOR_VIEW[view]);
}

/** A link opens a screen only when it has an address and their tiles offer it. */
export function phoneViewAllowed(view: string, who: Viewer): boolean {
  return Boolean(PHONE_VIEW_SLUGS[view] ?? PHONE_PERSON_SLUGS[view]) && phoneViewOffered(view, who);
}

/**
 * The screens that show one home's work, and what each says when no home is
 * picked. They ask in place, so the address, the title and the row in the
 * navigation stay put and the pick opens the screen itself. A new
 * house-scoped screen needs a line here, or it opens blank.
 */
const HOME_ASKS: Record<string, string> = {
  health: "Pick a home to see its health records",
  mar: "Pick a home to see its medications",
  isp: "Pick a home to see its ISP data",
  quicklog: "Pick a home to open its quick log",
  eventreports: "Pick a home to see its event reports",
  housecard: "Pick a home to see its house card",
  people: "Pick a home to see its Individuals",
  qa: "Pick a home to see its QA reviews",
};

/** What the screen asks when no home is picked; null when it needs none. */
export function homeAskFor(view: string): string | null {
  return HOME_ASKS[view] ?? null;
}

/** Where the subheader's back button goes. */
export function phoneParentOf(view: string): "home" | "health" | "hub" {
  if (view === "mar") return "health";
  if (view === "timeclock") return "hub";
  return "home";
}

/** The desktop page for a phone link opened on a computer. */
export function desktopRouteForPhoneView(
  view: string,
  who: { canPage: (page: string) => boolean; landingPage: string },
  individualId?: string,
): Route {
  const route: Route =
    individualId && CHART_ANCHOR_FOR_VIEW[view]
      ? { page: "Individual chart", individualId, anchor: CHART_ANCHOR_FOR_VIEW[view] }
      : view === "reports"
      ? { page: "Report Library" }
      : view === "qa"
      ? { page: "QA Review" }
      : view === "timeclock"
      ? { page: "Employee Hub", hubTab: "timeclock" }
      : view === "hub"
        ? { page: "Employee Hub" }
        : view === "housecard" || view === "eventreports"
          ? { page: "Sites & programs" }
          : ["health", "mar", "isp", "people"].includes(view)
            ? { page: "Individuals" }
            : { page: who.landingPage };
  return who.canPage(route.page) ? route : { page: who.landingPage };
}
