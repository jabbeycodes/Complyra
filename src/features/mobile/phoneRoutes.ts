/**
 * T658: the rules for the phone shell's own addresses (PHONE_VIEW_SLUGS in
 * navigation/routes.ts): who may open one from a link, which screen "back"
 * goes to, and what the same link means on a computer.
 */
import { PHONE_VIEW_SLUGS, type Route } from "../../navigation/routes";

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
};
const ALWAYS_OPEN = new Set(["tasks", "notifications"]);

/** A link opens a screen only when the person's own tiles offer it. */
export function phoneViewAllowed(
  view: string,
  who: { tiles: readonly string[]; canSeeMeds: boolean },
): boolean {
  if (!PHONE_VIEW_SLUGS[view]) return false;
  if (ALWAYS_OPEN.has(view)) return true;
  if (view === "mar" && !who.canSeeMeds) return false;
  return who.tiles.includes(TILE_FOR_VIEW[view]);
}

const NOT_HOUSE_SCOPED = new Set(["tasks", "notifications", "timeclock", "hub"]);

/** True when the screen shows one home's people, so a home comes first. */
export function needsHomePicked(view: string): boolean {
  return !NOT_HOUSE_SCOPED.has(view);
}

/**
 * Screens that ask for the home themselves, at their own address, so the
 * home picker does not stand in front of them.
 */
export function asksForItsHome(view: string): boolean {
  return view === "eventreports";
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
): Route {
  const route: Route =
    view === "timeclock"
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
