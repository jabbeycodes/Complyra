/**
 * Stable page addresses (audit A2, nav audit 2026-12-01).
 *
 * Pages used to be addressed by their sidebar label (`#Sites%20%26%20programs`),
 * so renaming a label broke bookmarks, and drill-downs (an Individual's chart,
 * a site's detail page) had no address at all: reload or Back dropped the
 * person or site. Every page now has one slug, drill-downs carry their id, and
 * the old label hashes and notification deep links still resolve here.
 *
 * Anything that is not a route (an in-page anchor such as `#chart-meds` or
 * `#help-faq`) parses to null so the router leaves it alone.
 */
import { categories } from "../domain";
import { notificationDestination } from "../features/notifications/notify";
import { controlledCountsLink } from "../data/controlledCounts";

/** One slug per page. The page label stays the in-app key. */
export const PAGE_SLUGS: Record<string, string> = {
  Overview: "overview",
  Dashboard: "dashboard",
  Scheduling: "scheduling",
  Platform: "platform",
  Agencies: "agencies",
  Individuals: "individuals",
  Appointments: "appointments",
  Consents: "consents",
  "Sites & programs": "sites",
  Intake: "intake",
  Staff: "staff",
  "Roles & access": "roles",
  Requirements: "requirements",
  Documents: "documents",
  "Document upload": "documents/upload",
  "Review queue": "review-queue",
  "Extraction review": "documents/extractions",
  "Audit center": "audit-center",
  "Audit Me": "audit-me",
  "QA Review": "qa",
  "Report Library": "reports",
  Acknowledgments: "acknowledgments",
  "Activity log": "activity",
  "AI settings": "ai-settings",
  Training: "training",
  Delegations: "delegations",
  Certificates: "certificates",
  "Weekly checklist": "weekly-checklist",
  "Checklist assignments": "checklist-assignments",
  "Supply forecast": "supply-forecast",
  "Controlled counts": "controlled-counts",
  "Medication orders": "medication-orders",
  Mileage: "mileage",
  "Employee Hub": "hub",
  Messages: "messages",
  Recognition: "recognition",
  Settings: "settings",
  Help: "help",
  /** Scores & what they mean (Employee Hub area). */
  "Scores guide": "scores",
};

const categorySlug = (category: string) =>
  `requirements/${category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
for (const category of categories) PAGE_SLUGS[category] = categorySlug(category);

const PAGE_BY_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(PAGE_SLUGS).map(([page, slug]) => [slug, page]),
);

/**
 * T658: the phone shell's own screens. They used to share the landing
 * page's address, so a link, a bookmark or a new tab could only ever open
 * Home. Each slug is one no desktop page uses (#/hub stays the full Employee
 * Hub; the phone's hub is #/my-hub). Such an address parses to the Overview
 * page plus `shellView`; on a computer App opens the matching desktop page
 * (features/mobile/phoneRoutes.ts).
 */
export const PHONE_VIEW_SLUGS: Record<string, string> = {
  tasks: "tasks",
  people: "people",
  health: "health",
  mar: "medications",
  notifications: "notifications",
  hub: "my-hub",
  timeclock: "time-clock",
  quicklog: "quick-log",
  eventreports: "event-reports",
  isp: "isp-data",
  housecard: "house-card",
  // T795: the desktop pages are #/reports and #/qa.
  reports: "report-library",
  qa: "qa-review",
};

/** T795: the phone screens about one person: `#/people/<id>/spending`. */
export const PHONE_PERSON_SLUGS: Record<string, string> = {
  spending: "spending",
  careplans: "care-plans",
  consents: "consents",
  lifeevents: "life-events",
};

const PHONE_VIEW_BY_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(PHONE_VIEW_SLUGS).map(([view, slug]) => [slug, view]),
);
const PHONE_PERSON_VIEW_BY_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(PHONE_PERSON_SLUGS).map(([view, slug]) => [slug, view]),
);

/**
 * Whose chart to open. An ID, never a name: two Individuals may share a name.
 * It is an object so that a name (a plain string) cannot be passed by mistake.
 */
export type ChartPerson = { individualId: string };

export type Route = {
  page: string;
  /** T658: the phone shell screen the address names (PHONE_VIEW_SLUGS, PHONE_PERSON_SLUGS). */
  shellView?: string;
  /** The person on "Individual chart", or on a phone screen about one person. */
  individualId?: string;
  /** The house on "Site detail", or the home whose count "Controlled counts" opens. */
  siteId?: string;
  /** An element id to scroll to once the page renders. */
  anchor?: string;
  /**
   * T171 tab leg: the Employee Hub tab the address names (`#/hub/payroll`).
   * Absent = the hub's default tab. The hub owns which ids exist for the
   * viewer; an id it cannot open falls back to the default tab.
   */
  hubTab?: string;
  /**
   * T592: the open conversation on the Messages page (`#/messages/<id>`).
   * Absent = the conversation list. Whether the viewer may read the thread
   * is decided by the messaging API (participants only), not here.
   */
  threadId?: string;
  /** F-541-1: one PCSP review (`#/documents/extractions/<id>`). Absent = the review list. */
  uploadId?: string;
  /** F-541-1: one PCSP signature sheet (`#/acknowledgments/<id>`). Absent = the list. */
  packetId?: string;
  /** T663: the event report on the "Event report" page (`#/event-reports/<id>`). */
  reportId?: string;
  /** T803: whose assignments are open on the Staff page (`#/staff/<id>/assignments`). */
  staffId?: string;
};

/** The Employee Hub's address segment shape for a tab id. */
const HUB_TAB_ID = /^[a-z][a-z0-9-]*$/;

export function routeHash(route: Route): string {
  if (route.page === "Individual chart" && route.individualId) {
    const anchor = route.anchor ? `#${route.anchor}` : "";
    return `#/plans/${encodeURIComponent(route.individualId)}${anchor}`;
  }
  if (route.page === "Site detail" && route.siteId) {
    return `#/sites/${encodeURIComponent(route.siteId)}`;
  }
  if (route.page === "Employee Hub" && route.hubTab && HUB_TAB_ID.test(route.hubTab)) {
    return `#/${PAGE_SLUGS["Employee Hub"]}/${route.hubTab}`;
  }
  if (route.page === "Messages" && route.threadId) {
    return `#/${PAGE_SLUGS.Messages}/${encodeURIComponent(route.threadId)}`;
  }
  if (route.page === "Extraction review" && route.uploadId) {
    return `#/${PAGE_SLUGS["Extraction review"]}/${encodeURIComponent(route.uploadId)}`;
  }
  if (route.page === "Acknowledgments" && route.packetId) {
    return `#/${PAGE_SLUGS.Acknowledgments}/${encodeURIComponent(route.packetId)}`;
  }
  if (route.page === "Controlled counts" && route.siteId) {
    return `#${controlledCountsLink(route.siteId)}`;
  }
  if (route.page === "Event report" && route.reportId) {
    return `#/event-reports/${encodeURIComponent(route.reportId)}`;
  }
  if (route.page === "Staff" && route.staffId) {
    return `#/${PAGE_SLUGS.Staff}/${encodeURIComponent(route.staffId)}/assignments`;
  }
  if (route.shellView && route.individualId && PHONE_PERSON_SLUGS[route.shellView]) {
    return `#/people/${encodeURIComponent(route.individualId)}/${PHONE_PERSON_SLUGS[route.shellView]}`;
  }
  if (route.shellView && PHONE_VIEW_SLUGS[route.shellView]) {
    return `#/${PHONE_VIEW_SLUGS[route.shellView]}`;
  }
  const slug = PAGE_SLUGS[route.page];
  return slug ? `#/${slug}` : `#${encodeURIComponent(route.page)}`;
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Hashes owned by standalone screens that render outside the app shell:
 * the punch-only kiosk and the account-free token pages (consent signing,
 * candidate intake, employee and family activation, the applicant cover
 * sheet). The router must never rewrite or redirect them: a link pasted
 * into a tab where the app is already up arrives as a hashchange that the
 * router sees before main.tsx's public-route switch, and rewriting it to
 * #/overview strands the visitor on Sign in (T263 retest, 2026-12-13).
 * Whether a token is valid is decided by each page and its RPC, not here.
 */
export function isStandaloneHash(hash: string): boolean {
  return /^#?\/(?:(?:clock\/k|employee-activate|cover-sheet)\/|(?:candidate-intake|family-activate|set-password|consent-sign)(?:\/|$)|setup\/?$)/.test(hash);
}

/** Parse a location hash into a route, or null when it is not a route. */
export function parseRouteHash(hash: string): Route | null {
  const raw = hash.replace(/^#/, "");
  if (!raw) return null;
  if (raw.startsWith("/")) {
    const [pathPart, ...anchorParts] = raw.split("#");
    const path = pathPart.split("?")[0].replace(/\/+$/, "");
    const anchorRaw = anchorParts.join("#");
    const anchor = /^[A-Za-z][\w-]*$/.test(anchorRaw) ? anchorRaw : undefined;
    const plan = /^\/plans\/([^/]+)$/.exec(path);
    if (plan) {
      const id = decode(plan[1]);
      return id ? { page: "Individual chart", individualId: id, anchor } : null;
    }
    const site = /^\/sites\/([^/]+)$/.exec(path);
    if (site) {
      const id = decode(site[1]);
      return id ? { page: "Site detail", siteId: id } : null;
    }
    // The hub's tab rides in the address like a drill-down id. The older
    // notification links (#/hub/binder, #/hub/candidates) already had
    // this shape, so they now open their tab through the same path.
    const hubTab = /^\/hub\/([^/]+)$/.exec(path);
    if (hubTab && HUB_TAB_ID.test(hubTab[1])) {
      return { page: "Employee Hub", hubTab: hubTab[1], anchor };
    }
    // T592: a conversation has its own address, so a notification, a
    // reload or Back reopens that thread instead of the inbox overview.
    const thread = /^\/messages\/([^/]+)$/.exec(path);
    if (thread) {
      const id = decode(thread[1]);
      return id ? { page: "Messages", threadId: id } : null;
    }
    // F-541-1: one review or one sheet. The database decides who may read it.
    const review = /^\/documents\/extractions\/([^/]+)$/.exec(path);
    if (review) {
      const id = decode(review[1]);
      return id ? { page: "Extraction review", uploadId: id } : null;
    }
    const sheet = /^\/acknowledgments\/([^/]+)$/.exec(path);
    if (sheet) {
      const id = decode(sheet[1]);
      return id ? { page: "Acknowledgments", packetId: id } : null;
    }
    // T663: an event report has its own address, so a notification, a
    // reload or a shared link opens that report. Who may read it is decided
    // by the event report API, not here.
    const report = /^\/event-reports\/([^/]+)$/.exec(path);
    if (report) {
      const id = decode(report[1]);
      return id ? { page: "Event report", reportId: id } : null;
    }
    // One home's controlled count, so a notice about a home opens that home.
    const count = /^\/controlled-counts\/([^/]+)$/.exec(path);
    if (count) {
      const id = decode(count[1]);
      return id ? { page: "Controlled counts", siteId: id } : null;
    }
    const assignments = /^\/staff\/([^/]+)\/assignments$/.exec(path);
    if (assignments) {
      const id = decode(assignments[1]);
      return id ? { page: "Staff", staffId: id } : null;
    }
    const about = /^\/people\/([^/]+)\/([^/]+)$/.exec(path);
    if (about) {
      const id = decode(about[1]);
      const view = PHONE_PERSON_VIEW_BY_SLUG[about[2]];
      return id && view ? { page: "Overview", shellView: view, individualId: id } : null;
    }
    const exact = PAGE_BY_SLUG[path.slice(1)];
    if (exact) return { page: exact, anchor };
    const shellView = PHONE_VIEW_BY_SLUG[path.slice(1)];
    if (shellView) return { page: "Overview", shellView };
    // Older notification deep links (/meds, /audit, /corrective-actions…).
    const legacy = notificationDestination(raw);
    return legacy ? { page: legacy.page, anchor: legacy.hash?.slice(1) } : null;
  }
  // Legacy label hashes: `#Sites%20%26%20programs`. Only known pages count,
  // so in-page anchors (`#chart-meds`) are never read as a page.
  const label = decode(raw)?.trim();
  if (label && PAGE_SLUGS[label]) return { page: label };
  return null;
}

/**
 * T171 (partner QA, 2026-12-10): the page the app shell renders on its
 * FIRST paint, read from the address the browser loaded.
 *
 * The page state used to start at "Overview" and only pick up the
 * address in a later effect. The page-visibility gate ran first, so any
 * viewer who cannot open the Overview (a DSP) was redirected to their
 * landing page — and the address rewritten — before the route was ever
 * read: a reload of #/hub came back on #/individuals. Starting from the
 * address means the gate judges the page the user actually asked for.
 *
 * Drill-down addresses start on their list page (the chart or site
 * resolves once the workspace loads, exactly as before); an address that
 * is not a route keeps the old "Overview" start.
 */
export function initialPageForHash(hash: string): string {
  const route = parseRouteHash(hash);
  if (!route) return "Overview";
  if (route.page === "Individual chart") return "Individuals";
  if (route.page === "Site detail") return "Sites & programs";
  return route.page;
}

/**
 * T171 follow-up: the per-tab marker that a desktop page is open over the
 * phone shell (opened from a tile, a task or a link at phone width). It
 * lives in sessionStorage, so it survives a reload of that tab and nothing
 * else.
 */
export const OPENED_OVER_SHELL_KEY = "complyrer.openedOverShell";

/**
 * T171 follow-up: the address the phone shell should read as a link on
 * arrival ("" = none, the shell shows its own Home).
 *
 * A followed link or a typed address always counts. A reload counts only
 * when the page being reloaded was opened over the shell. Otherwise the
 * address is one the shell is standing over: a desktop page left at its
 * old address when the window went narrow. Reading that address as a link
 * forced the desktop layout at phone width (the agency-logo-phone spec
 * lost its phone header). When the browser does not report the
 * navigation type, the address counts, as it did before.
 */
export function arrivalLinkHash(
  hash: string,
  navigationType: string | undefined,
  openedOverShell: boolean,
): string {
  if (navigationType === "reload" && !openedOverShell) return "";
  return hash;
}

/** The chart's Back button names where it returns. */
export function chartBackLabel(
  from: { page: string; siteId: string | null } | null,
  sites: ReadonlyArray<{ id: string; name: string }>,
): string {
  if (!from || from.page === "Individuals" || from.page === "Individual chart") {
    return "Back to individuals";
  }
  if (from.page === "Site detail") {
    const site = sites.find((s) => s.id === from.siteId);
    return site ? `Back to ${site.name}` : "Back to site";
  }
  return `Back to ${from.page}`;
}

/**
 * Breadcrumb trail: the sidebar section, then the page, then the drill-down.
 * Every crumb but the last names a page the user can click back to.
 */
export type Crumb = { label: string; page?: string; siteId?: string };

export function breadcrumbTrail(input: {
  page: string;
  groupOf: (page: string) => string | null;
  isCategory: boolean;
  personName: string | null;
  chartFrom: { page: string; siteId: string | null } | null;
  siteName: (siteId: string | null) => string | null;
  detailSiteId: string | null;
}): Crumb[] {
  const { page, groupOf, isCategory, personName, chartFrom, siteName, detailSiteId } = input;
  if (page === "Individual chart") {
    const parent: Crumb =
      chartFrom?.page === "Site detail" && chartFrom.siteId
        ? { label: siteName(chartFrom.siteId) ?? "Site", page: "Site detail", siteId: chartFrom.siteId }
        : chartFrom && chartFrom.page !== "Individuals" && chartFrom.page !== "Individual chart"
          ? { label: chartFrom.page, page: chartFrom.page }
          : { label: "Individuals", page: "Individuals" };
    const trail: Crumb[] = [];
    if (parent.page === "Site detail") trail.push({ label: "Sites & programs", page: "Sites & programs" });
    return [...trail, parent, { label: personName ?? "Chart" }];
  }
  if (page === "Site detail") {
    return [
      { label: "Sites & programs", page: "Sites & programs" },
      { label: siteName(detailSiteId) ?? "Site" },
    ];
  }
  // T663: an event report belongs to its home, whatever page the reader was
  // on when the notice came in.
  if (page === "Event report") {
    const home = siteName(detailSiteId);
    return [
      { label: "Sites & programs", page: "Sites & programs" },
      ...(home && detailSiteId ? [{ label: home, page: "Site detail", siteId: detailSiteId }] : []),
      { label: "Event report (GER)" },
    ];
  }
  if (isCategory) {
    return [{ label: "Requirements", page: "Requirements" }, { label: page }];
  }
  // The scores guide lives with the Employee Hub (its header links here).
  if (page === "Scores guide") {
    return [{ label: "Employee Hub", page: "Employee Hub" }, { label: "Scores & what they mean" }];
  }
  const group = groupOf(page);
  return group && group !== page ? [{ label: group }, { label: page }] : [{ label: page }];
}
