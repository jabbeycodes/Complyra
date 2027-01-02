/**
 * Phone → Desktop view switch (simulation batch 28): switching used to
 * drop the user on whatever page the desktop hash last held, in
 * whatever house the desktop filter remembered. The switch now
 * preserves the current screen and house scope: each shell view maps
 * to its desktop counterpart, and every site-scoped screen lands on
 * that same house's Site detail page.
 */

export interface DesktopTarget {
  page: string;
  /** Set only for "Site detail": the house to open. */
  siteId: string | null;
}

export function desktopTargetFor(input: {
  view: string;
  siteId: string | null;
  canPage: (page: string) => boolean;
}): DesktopTarget {
  const { view, siteId, canPage } = input;
  const siteDetail: DesktopTarget = siteId
    ? { page: "Site detail", siteId }
    : { page: "Overview", siteId: null };
  const named = (page: string): DesktopTarget =>
    canPage(page) ? { page, siteId: null } : siteDetail;
  switch (view) {
    case "messages":
      return named("Messages");
    case "hub":
    case "timeclock":
    case "yourshift":
      return named("Employee Hub");
    case "reports":
      return named("Report Library");
    case "qa":
      return named("QA Review");
    case "scheduling":
      return named("Scheduling");
    case "consents":
      return named("Consents");
    default:
      // home, tasks, people, health, mar, isp, quicklog, housecard, eventreports,
      // spending, careplans, lifeevents, sites, notifications: all
      // site-scoped work lives on the house's Site detail page.
      return siteDetail;
  }
}

/**
 * T592/T618: pages whose address the phone inbox writes: only Messages.
 * Scheduling (T653) has its own address too, written by scheduleAddress
 * below. Every other shell screen keeps the landing page's address
 * (restoredShellView), because their page addresses (#/hub, …) open the
 * desktop page over the shell. A conversation needs a real address on the
 * phone too: a reload, Back/Forward or a copied link must reopen the SAME
 * conversation, on the same #/messages/<id> the desktop uses.
 */
export function shellOwnsRoute(routePage: string | null | undefined): boolean {
  return routePage === "Messages";
}

/**
 * A link that names a page (a notification, an email, a pasted URL)
 * opened at phone width. It used to stop on the shell's home picker and
 * drop the page. Now it opens that page under the top bar's "Home"
 * return, so long as the person can open it. The landing page and the
 * Overview are where the shell already stands in, so they stay in the
 * shell.
 */
export function opensPageFromPhone(input: {
  routePage: string | null;
  landingPage: string;
  canPage: (page: string) => boolean;
}): boolean {
  const { routePage, landingPage, canPage } = input;
  if (!routePage) return false;
  if (routePage === landingPage || routePage === "Overview") return false;
  // T592/T618 (PR #520 retest): the shell has its own Messages screen,
  // which owns #/messages and #/messages/<id> at phone width (see
  // shellOwnsRoute), so a message link, a reload and Back/Forward all land
  // in the phone inbox instead of the desktop page squeezed onto a phone.
  if (shellOwnsRoute(routePage)) return false;
  // T653: the phone's own Scheduling screen owns #/scheduling.
  if (routePage === "Scheduling") return false;
  // Chart and home links resolve their own access once data loads.
  if (routePage === "Individual chart" || routePage === "Site detail") return true;
  return canPage(routePage);
}

/**
 * F-541-1: "Mobile view" pressed on a PCSP page stays on that page. The phone
 * shell has no screen of its own for them, so the switch dropped the person on
 * Home with the page's address still showing.
 */
export function staysOpenInMobileView(page: string): boolean {
  return ["Extraction review", "Acknowledgments", "Documents", "Document upload"].includes(page);
}

/**
 * T653: the address a phone screen should carry for the schedule. Scheduling
 * has its own address so a reload, a copied link and Desktop view all name
 * the screen being looked at; leaving it gives the landing page's address
 * back. null = leave the address alone.
 *
 * Only a screen change AWAY from Scheduling gives it back. The schedule's
 * address over any other screen is a link that was just followed and has not
 * been opened yet (one tapped as sign-in finished used to be thrown away).
 */
export function scheduleAddress(input: {
  view: string;
  /** The screen before this one; null when the shell has just started. */
  previousView: string | null;
  currentHash: string;
  scheduleHash: string;
  landingHash: string;
}): string | null {
  const { view, previousView, currentHash, scheduleHash, landingHash } = input;
  if (view === "scheduling") return currentHash === scheduleHash ? null : scheduleHash;
  return previousView === "scheduling" && currentHash === scheduleHash ? landingHash : null;
}

/**
 * T171 shell leg (partner retest, 2026-12-11): the shell screen a reload
 * should come back to, read from the reloaded history entry.
 *
 * Every shell screen is already a history entry (same address, the screen
 * in history.state.mobileView, NAV-AUDIT 2026-12-01), and the browser keeps
 * an entry's state across a reload. The shell only ever read its start
 * screen from App's intent, so a reload on My Hub came back to Home. T658:
 * most screens now also carry their own address (#/my-hub, #/health, …;
 * #/hub still names the full Employee Hub page), which the shell reads
 * first; this covers the ones that share the landing page's address.
 *
 * Only screens that stand on their own come back. Screens that need a
 * person picked in memory (spending, care plans, consents, life events)
 * and "Your shift" (absent when there is no shift) fall back to Home.
 */
const RESTORABLE_SHELL_VIEWS = new Set([
  "home",
  "sites",
  "mar",
  "isp",
  "health",
  "quicklog",
  "eventreports",
  "messages",
  "scheduling",
  "tasks",
  "people",
  "housecard",
  "hub",
  "timeclock",
  "reports",
  "qa",
  "notifications",
]);

export function restoredShellView(historyState: unknown): string | null {
  const view =
    historyState && typeof historyState === "object"
      ? (historyState as { mobileView?: unknown }).mobileView
      : undefined;
  return typeof view === "string" && RESTORABLE_SHELL_VIEWS.has(view) ? view : null;
}

/** T727: marks the entry of the landing page opened over the shell, whose address it shares. */
export const PAGE_OVER_SHELL = "pageOverShell";
