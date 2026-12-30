import { initials, plainText } from "../../data/plainText";
import { APPOINTMENTS_TAB_ID } from "../sectionLinks";
import { everyStaff } from "../../data/staffDeactivation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Bell,
  Briefcase,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Clock,
  FileSearch,
  FolderCheck,
  FolderOpen,
  HeartPulse,
  House,
  LibraryBig,
  ListChecks,
  ListTodo,
  LogOut,
  MessageSquare,
  PenLine,
  Search,
  IdCard,
  Settings as SettingsIcon,
  TriangleAlert,
  Users,
  Wallet,
  Zap,
  ChartColumn,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { AgencyMark } from "../AgencyLogoSettings";
import { ComplyRerMark } from "../../brand/ComplyrerBrand";
import type { ComplyraApi, WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { PersonalWorkItem } from "../../data/dashboard";
import { pageVisible, roleLabel } from "../../data/status";
import { sitesVisibleTo } from "../../data/dashboard";
import {
  isUnread,
  notificationCategory,
  notificationCategoryCounts,
  unreadBadgeText,
  type NotificationCategory,
} from "../notifications/notify";
import { AppSelect } from "../../components/AppSelect";
import { parseRouteHash, routeHash } from "../../navigation/routes";
import { PAGE_OVER_SHELL, scheduleAddress } from "./desktopSwitch";
import type { WorkspaceNotifications } from "../notifications/useWorkspaceNotifications";
import { checklistsTilePage, mobileTiles, type MobileTile, type MobileTileId } from "./tiles";
import {
  activeBottomNavFor,
  bottomNavItems,
  currentTileFor,
  moreSheetTiles,
  shellBottomNavVisible,
  startsWithoutHome,
  type BottomNavId,
} from "./bottomNav";
import BottomNavPill from "./BottomNavPill";
import MobileSheet from "./MobileSheet";
import MobileAccountMenu from "./MobileAccountMenu";
import {
  centralHour,
  greetingForHour,
  homeTasksSummaryText,
  pickMobileScopedSite,
  queueItemsForHome,
  type TrackingCategoryId,
} from "./today";
import { centralNowHhmm } from "./mar";
import { startAtTop } from "../../navigation/scrollPlace";
import { taskHouseSuffix } from "./taskText";
import { filterNotices, noticeDays, noticeTimeLabel, unreadLine } from "./notices";
import { homeAskFor, phoneParentOf, phoneViewAllowed, phoneViewOffered } from "./phoneRoutes";
import { canSeeMeds } from "../../data/chart";
import { canViewCare } from "../../data/careScreening";
import { canSeeConsents } from "../../data/consents";
import { canViewPersonalSpending } from "../../data/permissions";
import { useTodayTracking } from "./useTodayTracking";
import { personMedStatus } from "./people";
import MobileToday from "./MobileToday";
import MobileTrackingHero from "./MobileTrackingHero";
import MobileComplianceBand from "./MobileComplianceBand";
import type { MobileNav } from "./types";
import MobileMar from "./MobileMar";
import MobileHealth from "./MobileHealth";
import MobileQuickLog from "./MobileQuickLog";
import MobileEventReports from "./MobileEventReports";
import MobileHomePicker from "./MobileHomePicker";
import MobileMessages from "./MobileMessages";
import { eventReportNoticeId, messageNoticeThreadId, notificationDestination } from "../notifications/notify";
import { messagesHash, OPENED_FROM_LIST, openedFromList, shellEntryHash } from "./messageRoute";
import MobileScheduling, { MobileYourShiftDetail } from "./MobileScheduling";
import { useYourShift } from "./useYourShift";
import { yourShiftText } from "./scheduling";
import MobileHouseCard from "./MobileHouseCard";
import MobilePersonalSpending from "./MobilePersonalSpending";
import MobileCarePlans from "./MobileCarePlans";
import MobileConsents from "./MobileConsents";
import MobileLifeEvents from "./MobileLifeEvents";
import MobileHub, { type HubSection } from "./MobileHub";
import MobileTimeClock from "./MobileTimeClock";
import { createHrStore } from "../../data/hrStore";
import MobileReports from "./MobileReports";
import MobileQaReview from "./MobileQaReview";
import MobileIsp from "./MobileIsp";
import { keepOpenRecord } from "./openRecord";
import MobilePeopleList from "./MobilePeopleList";
import MobileDischargedList from "./MobileDischargedList";
import FirstStepsCard from "../firstSteps/FirstStepsCard";
import UnpublishedWeekAlert from "../overview/UnpublishedWeekAlert";
import UpcomingShiftHome from "../scheduling/UpcomingShiftHome";
import { rememberShiftFocus, shiftIdFromLink } from "../../data/shiftSafeguards";
import MobileOpenPriorities, { openPrioritiesForHome } from "./MobileOpenPriorities";
import type { Requirement } from "../../domain";
import "./mobile.css";
import { roleDashboardKind } from "../../data/dashboard";
import { PLACEMENTS_NOT_IN_ACCESS, canReadPlacements, individualsInScope } from "../../data/siteCapacity";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";

export type ShellView =
  | "home"
  | "sites"
  | "mar"
  | "isp"
  | "health"
  | "quicklog"
  | "eventreports"
  | "messages"
  | "scheduling"
  | "yourshift"
  | "tasks"
  | "people"
  | "housecard"
  | "spending"
  | "careplans"
  | "consents"
  | "lifeevents"
  | "hub"
  | "timeclock"
  | "reports"
  | "qa"
  | "notifications";

const TILE_ICONS: Record<MobileTileId, LucideIcon> = {
  ispData: ClipboardList,
  health: HeartPulse,
  quickLog: Zap,
  eventReports: TriangleAlert,
  messages: MessageSquare,
  scheduling: CalendarDays,
  timeClock: Clock,
  myHub: Briefcase,
  myTasks: ListTodo,
  individuals: Users,
  staff: IdCard,
  appointments: CalendarDays,
  checklists: ListChecks,
  houseCard: Wallet,
  reports: LibraryBig,
  documents: FolderOpen,
  binderBoard: FolderCheck,
  qaReview: BadgeCheck,
  pcspReviews: FileSearch,
  signatureSheets: PenLine,
};

const VIEW_TITLES: Partial<Record<ShellView, string>> = {
  sites: "Select your home",
  mar: "Medications",
  isp: "ISP Data",
  health: "Health",
  quicklog: "Quick log",
  eventreports: "Event Reports",
  messages: "Messages",
  scheduling: "Scheduling",
  yourshift: "Your shift",
  tasks: "My Tasks",
  people: "Individuals",
  housecard: "House Card",
  spending: "Personal spending",
  careplans: "Care plans",
  consents: "Consents",
  lifeevents: "Life events",
  hub: "My Hub",
  timeclock: "Time clock",
  reports: "Report Library",
  qa: "QA Review",
  notifications: "Notifications",
};

const TONE_LABELS: Record<PersonalWorkItem["tone"], string> = {
  overdue: "Overdue",
  due: "Due",
  review: "Needs review",
};

function siteStorageKey(userId: string) {
  return `complyrer.mobileSite.${userId}`;
}

/**
 * DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31): a DSP's home picker and
 * scoped home come only from their assigned homes — membership home plus
 * active assignment sites (sitesVisibleTo, the same rule the desktop
 * applies). Other roles keep the workspace list as delivered.
 */
export function shellSites(session: SessionUser, workspace: WorkspaceView) {
  return session.roleKey === "dsp"
    ? sitesVisibleTo(session, workspace.sites, workspace.staff, workspace.assignmentSiteIds)
    : workspace.sites;
}

export default function MobileShell({
  api,
  session,
  workspace,
  queueItems,
  priorities = [],
  notifications,
  messageUnread = 0,
  onSignOut,
  onDesktopView,
  nav,
  startView,
  messageThreadId = null,
  messagesRouted = false,
  homeHash,
  onMessagesRoute,
  scheduleRouted = false,
  onScheduleRoute,
}: {
  api: ComplyraApi;
  session: SessionUser;
  workspace: WorkspaceView;
  queueItems: PersonalWorkItem[];
  /**
   * The desktop bell dialog's "Open priorities" (App's alertItems: overdue,
   * expired and pending-review requirements in the person's scope). The
   * phone Home shows this home's slice of them (MobileOpenPriorities).
   */
  priorities?: Requirement[];
  /**
   * T562: the same notifications source the desktop bell reads (App's one
   * useWorkspaceNotifications). The shell never fetches its own copy, so
   * the phone list and badge cannot drift from the desktop's.
   */
  notifications: WorkspaceNotifications;
  /** T784: unread messages (App's one useMessageUnread), for the badges. */
  messageUnread?: number;
  onSignOut: () => void;
  /**
   * Switch to the desktop layout, preserving the current screen and
   * house scope (batch 28): the shell reports where it is, App maps it
   * to the desktop page for the same work in the same house.
   */
  onDesktopView: (target: { view: ShellView; siteId: string | null }) => void;
  nav: MobileNav;
  /**
   * Where the platform bottom navigation (on the desktop-layout pages)
   * asked the shell to open. Read once at mount — the shell remounts on
   * every return from a deep-linked page, so a fresh intent always lands
   * on a fresh mount. A house-scoped screen asks for its own home when none
   * is picked; for the rest, the home picker still comes first for a
   * multi-home user with no remembered home.
   */
  startView?: ShellView;
  /**
   * T592/T618: the conversation the address names (#/messages/<id>), from
   * App's single route state; null = the inbox list. The phone inbox and
   * the desktop page read the same value, so they cannot disagree.
   */
  messageThreadId?: string | null;
  /** T592/T618: the address names the Messages page (#/messages[/<id>]). */
  messagesRouted?: boolean;
  /** The shell's own address (the landing page), for leaving Messages or Scheduling. */
  homeHash?: string;
  /**
   * T592/T618: the shell moved the address into the inbox (a thread id, or
   * null for the list) or out of it (undefined). App keeps its route state
   * in step; the shell has already written the history entry.
   */
  onMessagesRoute?: (threadId: string | null | undefined) => void;
  /** T653: the address names the Scheduling page. */
  scheduleRouted?: boolean;
  /** T653: the shell moved the address onto (true) or off Scheduling. */
  onScheduleRoute?: (open: boolean) => void;
}) {
  // The agency's operating rules (dose window for Up next).
  const operatingRules = useOperatingRules(session);
  const sites = shellSites(session, workspace);
  const [siteId, setSiteId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(siteStorageKey(session.userId));
    } catch {
      return null;
    }
  });
  const storedSite = sites.find((site) => site.id === siteId) ?? null;
  // Scope resolves from the remembered pick or the membership home —
  // never from list order. The membership home only scopes home-anchored
  // roles (house manager, DSP); for multi-home roles (nurse, program
  // manager, …) it is a home base, not a pick, so with several visible
  // homes and no remembered pick the scope stays unresolved and the
  // picker opens instead of rendering an arbitrary house's name and
  // data (simulation batch 17; wave 4A retest item 3, 2026-10-31).
  const scopedSite = pickMobileScopedSite(
    sites,
    siteId,
    session.siteId,
    session.roleKey,
  );
  // Multi-home users with no remembered home pick one first (the shell's
  // home-first rule); single-home users skip straight in.
  // T592: an address naming Messages (a reload, Back, a message link)
  // opens the phone inbox straight away. Messages are not house-scoped, so
  // the home picker does not stand in front of a conversation.
  // T653: Scheduling has its own house picker, so a link to it opens it.
  const openOnSchedule = scheduleRouted && pageVisible(session, "Scheduling");
  const tiles = useMemo(
    () =>
      mobileTiles({
        roleKey: session.roleKey,
        permissions: session.permissions,
        canPage: (page) => pageVisible(session, page),
      }),
    [session],
  );
  // T658: the screen the address names (#/health, #/time-clock, …), when
  // this person's own tiles offer it. Read from the address itself, so a
  // link, a reload, a new tab and Back all open the same screen.
  const viewer = {
    tiles: tiles.map((tile) => tile.id),
    canSeeMeds: canSeeMeds(session.roleKey),
    // T795: the rules Health uses for the same rows.
    personScreens: [
      ...(canViewPersonalSpending(session.roleKey) ? ["spending"] : []),
      ...(canViewCare(session.roleKey) ? ["careplans"] : []),
      ...(canSeeConsents(session.roleKey) ? ["consents"] : []),
      "lifeevents",
    ],
  };
  const readRoutedView = (): ShellView | null => {
    const named = parseRouteHash(window.location.hash)?.shellView;
    return named && phoneViewAllowed(named, viewer) ? (named as ShellView) : null;
  };
  // T795: the person a screen about one person is on. Whether the viewer may
  // see them is decided where the screen is drawn (recordPerson).
  const readRoutedPerson = () => parseRouteHash(window.location.hash)?.individualId ?? null;
  const readRoutedViewRef = useRef(readRoutedView);
  readRoutedViewRef.current = readRoutedView;
  // The screen the address names right now, its own ones included, when this
  // person may open it.
  const namedScreen = (): ShellView | null => {
    const page = parseRouteHash(window.location.hash)?.page;
    if (page === "Messages" || page === "Scheduling") {
      return pageVisible(session, page) ? (page === "Messages" ? "messages" : "scheduling") : null;
    }
    return readRoutedView();
  };
  // A house-scoped screen opened from a full page's More sheet, or restored
  // by a reload or Back, asks for its home itself like a linked one does.
  const startAsks =
    startView && homeAskFor(startView) && phoneViewOffered(startView, viewer) ? startView : null;
  const [view, setView] = useState<ShellView>(() =>
    // Asked for by a full page's bar or More, a reload or Back, with no
    // address naming another screen: one that is not about a home opens
    // as it is, and the home picker does not stand in front of it.
    startView && !messagesRouted && !openOnSchedule && !readRoutedView() && startsWithoutHome(startView, tiles)
      ? startView
      : messagesRouted
      ? "messages"
      : openOnSchedule
        ? "scheduling"
        : (readRoutedView() ??
          startAsks ??
          ((sites.length > 1 && !storedSite) || (!scopedSite && sites.length > 0)
            ? "sites"
            : (startView ?? "home"))),
  );
  const [ispPersonId, setIspPersonId] = useState<string | null>(null);
  // The person whose Personal spending, Care plans, Consents or Life events
  // are open: set from their row, or read from the address (T795).
  const [recordPersonId, setRecordPersonId] = useState<string | null>(readRoutedPerson);
  const recordPersonRef = useRef(recordPersonId);
  recordPersonRef.current = recordPersonId;
  const openRecordFor = (next: "spending" | "careplans" | "consents" | "lifeevents", personId: string) => {
    setRecordPersonId(personId);
    setView(next);
  };
  // Where the next hub entry should land: the home compliance band
  // deep-links to My Compliance; the hub tile starts at the hub home.
  const [hubStartSection, setHubStartSection] = useState<HubSection>("home");
  const staffNames = useMemo(
    () => new Map(everyStaff(workspace).map((member) => [member.id, member.name])),
    [workspace],
  );
  const [ispKey, setIspKey] = useState(0);
  const [ispFormActive, setIspFormActive] = useState(false);
  const [messagesInThread, setMessagesInThread] = useState(false);
  // T592/T618: read inside the history effect without re-running it.
  const messageThreadRef = useRef(messageThreadId);
  messageThreadRef.current = messageThreadId;
  const onMessagesRouteRef = useRef(onMessagesRoute);
  onMessagesRouteRef.current = onMessagesRoute;
  const homeHashRef = useRef(homeHash);
  homeHashRef.current = homeHash;
  const [menuOpen, setMenuOpen] = useState(false);
  // T581: true only when Home's "Find a person" opened the Individuals tab,
  // so the People tab itself never pops the keyboard up uninvited.
  const [peopleSearchFocus, setPeopleSearchFocus] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const navItems = useMemo(
    () =>
      bottomNavItems(tiles, { dashboard: pageVisible(session, "Dashboard") }),
    [tiles, session],
  );
  const sheetTiles = useMemo(() => moreSheetTiles(tiles), [tiles]);

  const people = useMemo(
    () =>
      scopedSite
        ? workspace.individuals.filter(
            (person) => person.siteId === scopedSite.id,
          )
        : [],
    [workspace.individuals, scopedSite],
  );
  // T775: the people in this viewer's other homes, by the rule the desktop
  // list uses, so a name search on the phone finds them too.
  const peopleElsewhere = useMemo(
    () =>
      scopedSite
        ? individualsInScope(workspace.individuals, sites, workspace.assignedIndividualIds).filter(
            (person) => person.siteId !== scopedSite.id,
          )
        : [],
    [workspace.individuals, workspace.assignedIndividualIds, sites, scopedSite],
  );
  // T795: an address may name anyone, so the person must be one this viewer's
  // own lists hold (the rule a chart link follows).
  const recordPerson = useMemo(
    () =>
      individualsInScope(workspace.individuals, sites, workspace.assignedIndividualIds).find(
        (person) => person.id === recordPersonId,
      ),
    [workspace.individuals, workspace.assignedIndividualIds, sites, recordPersonId],
  );
  // T538: discharged people whose last home is this one (archive readers only;
  // the workspace carries none for anyone else).
  const dischargedPeople = useMemo(
    () =>
      scopedSite
        ? (workspace.dischargedIndividuals ?? []).filter(
            (person) => person.siteId === scopedSite.id,
          )
        : [],
    [workspace.dischargedIndividuals, scopedSite],
  );

  // Returning to the home view bumps the tracking refresh key exactly
  // once per return, so doses and entries recorded in the MAR/ISP flows
  // are reflected on the donut, Up next, and the greeting summary
  // without a page reload. No polling — a return is the only trigger.
  // NAV-AUDIT (2026-12-01): every shell screen is a history entry (same
  // URL, view in history.state), so the browser's Back button and the
  // Android hardware Back button step back through screens instead of
  // leaving the app from wherever the user is.
  // T592/T618: the entry also carries an ADDRESS when the screen is the
  // inbox (#/messages[/<id>]) or leaves it (back to the landing page), so
  // a reload, Back/Forward and a copied link name what is on screen.
  const viewFromHistory = useRef(false);
  const firstScreen = useRef(true);
  const viewRef = useRef(view);
  viewRef.current = view;
  // T727: written before the new screen paints or scrolls. Written later, the
  // old entry was still current while the window went to the top, so Back
  // found "top" as the place the person had left.
  useLayoutEffect(() => {
    // The screen the shell starts on belongs to the entry already there. A
    // reload that starts on another one (Home, then the picker) used to add
    // an entry, and Back had to be pressed twice.
    const starting = firstScreen.current;
    firstScreen.current = false;
    if (viewFromHistory.current) {
      viewFromHistory.current = false;
      return;
    }
    // A link followed while the shell was starting: the address already names
    // another screen, and the change is still on its way to the listeners.
    // Writing here gave that address to Home and the link was lost.
    if (starting) {
      const named = namedScreen();
      if (named && named !== view) return;
    }
    const current = (window.history.state as { mobileView?: string } | null)?.mobileView;
    const address = shellEntryHash({
      view,
      threadId: messageThreadRef.current,
      personId: recordPersonRef.current,
      currentHash: window.location.hash,
      homeHash: homeHashRef.current ?? window.location.hash,
    });
    const sameAddress = address === undefined || address === window.location.hash;
    if (current !== view || !sameAddress) {
      if (current === undefined || starting) {
        window.history.replaceState({ mobileView: view }, "", address);
      } else {
        window.history.pushState({ mobileView: view, from: current }, "", address);
      }
    }
    if (view === "messages") onMessagesRouteRef.current?.(messageThreadRef.current);
    else if (address !== undefined) onMessagesRouteRef.current?.(undefined);
    // Only a change of screen writes the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const next = (event.state as { mobileView?: ShellView } | null)?.mobileView;
      if (!next) return;
      setMenuOpen(false);
      setRecordPersonId(readRoutedPerson());
      // Back between two inbox entries (a thread and its list) keeps the
      // screen; only the address (App's thread id) changes. Flagging it
      // anyway would swallow the NEXT real screen change's history entry.
      if (next === viewRef.current) return;
      viewFromHistory.current = true;
      setView(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // T658: a phone address pasted or followed while the shell is up. Its
  // entry has no state yet (Back/Forward entries do, and onPop owns those).
  useEffect(() => {
    const onHash = () => {
      const state = window.history.state as { mobileView?: string; [PAGE_OVER_SHELL]?: boolean } | null;
      if (state?.mobileView || state?.[PAGE_OVER_SHELL]) return;
      const hash = window.location.hash;
      const named = parseRouteHash(hash)?.shellView;
      if (!named && hash !== homeHashRef.current) return;
      const next = readRoutedViewRef.current() ?? "home";
      setMenuOpen(false);
      setRecordPersonId(readRoutedPerson());
      if (next === viewRef.current) {
        const address = next === "home" ? homeHashRef.current : hash;
        window.history.replaceState({ mobileView: next }, "", address);
      } else setView(next);
    };
    window.addEventListener("hashchange", onHash);
    // An address followed between the first drawing and this line has had its
    // event already. Anything older is stamped with its screen and is skipped.
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // T658: "‹ Health" and "‹ My Hub" step back to the screen the person came
  // from (like the system Back); reached by a link, they open the parent.
  const goToParent = () => {
    const parent = phoneParentOf(view);
    const from = (window.history.state as { from?: string } | null)?.from;
    if (parent !== "home" && from === parent) window.history.back();
    else {
      if (parent === "hub") setHubStartSection("home");
      setView(parent);
    }
  };
  // T592: a message link pasted or followed while the shell is up (App
  // reads the address and names the Messages page) opens the inbox.
  useEffect(() => {
    if (messagesRouted && viewRef.current !== "messages") setView("messages");
  }, [messagesRouted]);
  // T592/T618: open (id) or close (null) a conversation in the inbox. The
  // address changes with it, so the URL never names another thread than
  // the one on screen.
  const changeMessageThread = useCallback(
    (threadId: string | null, options: { replace?: boolean } = {}) => {
      const address = messagesHash(threadId);
      if (window.location.hash !== address) {
        // Only a thread tapped on the inbox LIST screen stacks on a list
        // entry; one opened from another screen (a bell notice) does not,
        // so its "‹ Conversations" turns into the list in place.
        const fromList =
          Boolean(threadId) &&
          !options.replace &&
          !messageThreadRef.current &&
          viewRef.current === "messages";
        const state = fromList
          ? { mobileView: "messages", [OPENED_FROM_LIST]: true }
          : { mobileView: "messages" };
        if (options.replace) window.history.replaceState(state, "", address);
        else window.history.pushState(state, "", address);
      }
      onMessagesRouteRef.current?.(threadId);
    },
    [],
  );
  // "‹ Conversations": a thread opened from the list steps back to that
  // list entry, exactly like the system Back; a thread reached by a link
  // or a reload turns into the list in place.
  const backToMessageList = useCallback(() => {
    if (openedFromList(window.history.state)) window.history.back();
    else changeMessageThread(null, { replace: true });
  }, [changeMessageThread]);
  // T653: runs after the history effect above, so the entry it just wrote is
  // the one that gets the address. Back/Forward restore it with the entry.
  // Coming from Messages, that effect gives the address back to the shell
  // first and this one then names Scheduling, so Scheduling wins.
  const scheduleViewBefore = useRef<ShellView | null>(null);
  useEffect(() => {
    const previousView = scheduleViewBefore.current;
    scheduleViewBefore.current = view;
    if (!homeHash) return;
    const address = scheduleAddress({
      view,
      previousView,
      currentHash: window.location.hash,
      scheduleHash: routeHash({ page: "Scheduling" }),
      landingHash: homeHash,
    });
    if (address === null) return;
    window.history.replaceState(window.history.state, "", address);
    onScheduleRoute?.(view === "scheduling");
    // Only a change of screen moves the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  // A schedule link followed while the shell is already up.
  useEffect(() => {
    if (openOnSchedule) setView("scheduling");
  }, [openOnSchedule]);
  const [homeRefreshKey, setHomeRefreshKey] = useState(0);
  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current !== "home" && view === "home") {
      setHomeRefreshKey((key) => key + 1);
    }
    previousView.current = view;
    if (view !== "people") setPeopleSearchFocus(false);
  }, [view]);

  const tracking = useTodayTracking({
    api,
    session,
    siteId: scopedSite?.id ?? null,
    people,
    canChecklist: pageVisible(session, "Weekly checklist"),
    refreshKey: homeRefreshKey,
  });

  // A screen opened by a tap starts at its top, and so does the shell when
  // it comes back from a full page: the window kept that page's scroll, so
  // Home opened at its bottom. Back and Forward keep the place it was left
  // at (startAtTop leaves those alone).
  useLayoutEffect(startAtTop, [view]);

  // The "Your shift" strip: the signed-in person's own shift today at
  // the picked home, with the accountability engine's counts for its
  // window. Managers tap through to the Scheduling board; everyone else
  // gets a read-only detail of their own shift. Absent entirely when
  // they have no shift today.
  const ownShift = useYourShift({
    api,
    session,
    siteId: scopedSite?.id ?? null,
    refreshKey: homeRefreshKey,
  });
  const canOpenScheduling = pageVisible(session, "Scheduling");
  const ownShiftText = ownShift.acc ? yourShiftText(ownShift.acc) : null;
  const ownShiftStrip = ownShift.acc && ownShiftText ? (
    <button
      type="button"
      className="msh-row msh-yourshift"
      onClick={() => setView(canOpenScheduling ? "scheduling" : "yourshift")}
    >
      <span className="msh-row-main">
        <strong>{ownShiftText.title}</strong>
        <small className="msh-status-text">{ownShiftText.detail}</small>
      </span>
      <span className="msh-chevron" aria-hidden="true">
        ›
      </span>
    </button>
  ) : null;

  const clockStore = useMemo(
    () => createHrStore({ agencyId: session.agencyId, userId: session.userId }),
    [session.agencyId, session.userId],
  );
  const phoneClockCheck = useCallback(() => api.phoneClockAllowed(), [api]);
  // D71: does the next punch need a location (every house pinned + locked)?
  const clockLocationCheck = useCallback(() => api.clockLocationRequirement(), [api]);

  // Houses the Scheduling board may show this viewer — the desktop
  // page's own scoping (an HM's houses; PM/admin every house).
  const schedSites = useMemo(
    () => sitesVisibleTo(session, workspace.sites, workspace.staff, workspace.assignmentSiteIds),
    [session, workspace],
  );
  // T672: the house picked on the Scheduling screen, held here so the
  // header names the house on view. It never changes the home the rest of
  // the shell records against; it opens on that home.
  const [schedPickId, setSchedPickId] = useState<string | null>(null);
  const schedSite =
    schedSites.find((site) => site.id === schedPickId) ??
    schedSites.find((site) => site.id === scopedSite?.id) ??
    schedSites[0] ??
    null;
  const headerSite = view === "scheduling" ? schedSite : scopedSite;

  // T562: one source with the desktop — same rows, same unread count.
  const notifRows = notifications.notifications;
  const unreadCount = notifications.unread;
  const refreshNotifications = notifications.refresh;
  const markNotificationsRead = (ids: string[]) => notifications.markManyRead(ids);
  // T652: one type at a time. T660: search and an unread filter over it.
  const [notifType, setNotifType] = useState<NotificationCategory | "all">("all");
  const notifTypeCounts = notificationCategoryCounts(notifRows);
  const typeFilter = notifTypeCounts.some((type) => type.id === notifType) ? notifType : "all";
  const [noticeQuery, setNoticeQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const shownNotices = filterNotices(
    typeFilter === "all" ? notifRows : notifRows.filter((row) => notificationCategory(row.type) === typeFilter),
    { query: noticeQuery, unreadOnly },
  );

  const rememberSite = (id: string) => {
    setSiteId(id);
    setSchedPickId(null);
    try {
      window.localStorage.setItem(siteStorageKey(session.userId), id);
    } catch {
      // Storage unavailable (private mode) — the pick still applies.
    }
  };
  const pickSite = (id: string) => {
    rememberSite(id);
    setView("home");
  };
  const homeAsk = scopedSite ? null : homeAskFor(view);

  const openTile = (id: MobileTileId) => {
    switch (id) {
      case "ispData":
        // Tapped while already there, it starts over: not at the open note.
        // From another screen, that screen's open note stays for Back.
        if (view === "isp") keepOpenRecord("openShiftNote", null);
        setIspPersonId(null);
        setIspKey((value) => value + 1);
        setView("isp");
        break;
      case "health":
        setView("health");
        break;
      case "quickLog":
        setView("quicklog");
        break;
      case "eventReports":
        setView("eventreports");
        break;
      case "messages":
        // PR #523 review: through the one address writer, so a tap while a
        // thread is open (view already "messages", no [view] effect) still
        // moves the URL back to #/messages.
        changeMessageThread(null);
        setView("messages");
        break;
      case "scheduling":
        setView("scheduling");
        break;
      case "timeClock":
        // The Time Clock stays in the mobile experience (batches
        // 29–30: it used to leave the shell for the desktop Employee
        // Hub and land on My Schedule).
        // T658: its own screen, with its own address (#/time-clock).
        setView("timeclock");
        break;
      case "myHub":
        setHubStartSection("home");
        setView("hub");
        break;
      case "reports":
        setView("reports");
        break;
      case "documents":
        nav.openPage("Documents");
        break;
      case "binderBoard":
        nav.openHubTab?.("binder-board");
        break;
      case "qaReview":
        setView("qa");
        break;
      case "myTasks":
        setView("tasks");
        break;
      case "individuals":
        setView("people");
        break;
      case "staff":
        nav.openPage("Staff");
        break;
      case "appointments":
        nav.openPage("Appointments");
        break;
      case "checklists":
        nav.openPage(checklistsTilePage((page) => pageVisible(session, page)));
        break;
      case "houseCard":
        setView("housecard");
        break;
      case "pcspReviews":
        nav.openPage("Extraction review");
        break;
      case "signatureSheets":
        nav.openPage("Acknowledgments");
        break;
    }
  };

  const openIspForPerson = (personId: string) => {
    setIspPersonId(personId);
    setIspKey((value) => value + 1);
    setView("isp");
  };

  const openCategory = (id: TrackingCategoryId) => {
    // Medications live under Health (founder directive, 2026-10-31):
    // the tracking card's Medications door lands on the Health surface,
    // whose Medications section opens the MAR. The MAR itself is only
    // ever entered from within Health (or Quick log's Health flow).
    if (id === "medications") setView("health");
    else if (id === "ispData") openTile("ispData");
    else if (id === "checklists")
      nav.openPage(checklistsTilePage((page) => pageVisible(session, page)));
  };

  const openQueueItem = (item: PersonalWorkItem) => {
    const fromTasks = view === "tasks";
    if (item.personName) nav.openPersonChart(item.personName, undefined, fromTasks);
    else nav.openPage("Overview", fromTasks);
  };

  const goNav = (id: BottomNavId) => {
    if (id === "more") {
      setSheetOpen(true);
      return;
    }
    // Tapping the screen already on view goes back to its top.
    if (id === view) startAtTop();
    // The Dashboard is a platform page (PR #430), not a shell view.
    if (id === "dashboard") nav.openPage("Dashboard");
    else if (id === "home") setView("home");
    else if (id === "tasks") setView("tasks");
    else if (id === "people") setView("people");
  };

  const activeNav = activeBottomNavFor(view);
  const currentTile = currentTileFor(view);

  // The pill shows on EVERY shell screen (batches 28–30) — see
  // shellBottomNavVisible. In the MAR the pass tab bar stacks above
  // the pill (mobile.css, .with-mar-tabs) instead of replacing it.
  const showBottomNav = shellBottomNavVisible({
    view,
    ispFormActive,
    messagesInThread,
  });

  // The home's "Today at …" surface shows only this home's slice of the
  // personal queue — the full queue lives in My Tasks (simulation
  // batch 17: another house's overdue tasks under this house's name).
  const homeQueueItems = useMemo(
    () => queueItemsForHome(queueItems, scopedSite?.name ?? null),
    [queueItems, scopedSite],
  );

  const homePriorities = useMemo(
    () => openPrioritiesForHome(priorities, scopedSite?.name ?? null),
    [priorities, scopedSite],
  );

  const greeting = greetingForHour(centralHour());
  const firstName = plainText(session.fullName).split(" ")[0];
  const summaryParts: string[] = [];
  if (!tracking.loading && tracking.medsLeft !== null) {
    summaryParts.push(
      tracking.medsLeft > 0
        ? `${tracking.medsLeft} med dose${tracking.medsLeft === 1 ? "" : "s"} left to record`
        : "All med doses recorded",
    );
  }
  // The greeting counts this home's slice of the queue; the badge and
  // My Tasks count the whole queue. When the slice is a subset, the
  // sentence names both numbers so the two surfaces never look broken
  // against each other (simulation batch 65).
  const tasksSummary = homeTasksSummaryText(
    queueItems.length,
    homeQueueItems.length,
    scopedSite?.name ?? null,
  );
  if (tasksSummary) {
    summaryParts.push(tasksSummary);
  }

  return (
    <div className={`msh-shell${view === "mar" && scopedSite ? " with-mar-tabs" : ""}`}>
      <header className="msh-header">
        {/* The agency leads; Complyrer is the small mark beside it
            (founder, 2026-12-05). A logo usually carries the agency's
            name, so the name shows only when there is no logo. */}
        {/* Lockup sized to the band (founder, 2026-12-09: "too huge"):
            the agency logo at 28px and the Complyrer mark at 20px sit at
            the scale of the bell and avatar glyphs, not over them, and the
            logo carries no box of its own (chrome.css, section 7). */}
        <div className="msh-brand">
          <span className="msh-brand-platform">
            <ComplyRerMark size={20} />
          </span>
          <AgencyMark
            name={session.agencyName}
            logoUrl={workspace.branding?.logoUrl ?? null}
            size={28}
            wide
          />
          {!workspace.branding?.logoUrl && (
            <span className="msh-brand-agency">{session.agencyName}</span>
          )}
          {headerSite && (
            <span className="msh-brand-home">• {headerSite.name}</span>
          )}
        </div>
        <div className="msh-header-actions">
          <button
            type="button"
            className="msh-bell"
            aria-current={view === "notifications" ? "page" : undefined}
            aria-label={
              unreadCount > 0
                ? `Notifications, ${unreadCount} unread`
                : "Notifications"
            }
            onClick={() => {
              setMenuOpen(false);
              setView("notifications");
              void refreshNotifications();
            }}
          >
            <Bell size={21} aria-hidden="true" />
            {unreadCount > 0 && (
              // Same cap as the desktop bell (99+); the label keeps the
              // exact count.
              <span className="msh-bell-badge" aria-hidden="true">
                {unreadBadgeText(unreadCount)}
              </span>
            )}
          </button>
          <div className="msh-avatar-wrap">
            <MobileAccountMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              fullName={plainText(session.fullName)}
              initials={initials(session.fullName)}
              roleLine={`${roleLabel(session.roleKey, session.jobTitle)} · ${session.agencyName}`}
              canSwitchHome={sites.length > 1}
              onSwitchHome={() => setView("sites")}
              onSettings={() => nav.openPage("Settings")}
              onDesktopView={() =>
                onDesktopView({ view, siteId: scopedSite?.id ?? null })
              }
              onSignOut={onSignOut}
            />
          </div>
        </div>
      </header>

      {view !== "home" && (
        <div className={`msh-subheader${view === "reports" ? " pinned" : ""}`}>
          <button
            type="button"
            className="msh-text-button"
            onClick={goToParent}
          >
            {`‹ ${{ home: "Home", health: "Health", hub: "My Hub" }[phoneParentOf(view)]}`}
          </button>
          <strong>{VIEW_TITLES[view]}</strong>
        </div>
      )}

      <main className={`msh-main${showBottomNav ? " with-nav" : ""}`}>
        {view === "home" && (
          <>
            <section className="msh-greeting">
              <p className="msh-greeting-eyebrow">
                {greeting}, {firstName}
              </p>
              <h1 className="msh-greeting-title">
                {scopedSite ? `Today at ${scopedSite.name}` : "Your day today"}
              </h1>
              <p className="msh-greeting-summary">
                {summaryParts.length > 0
                  ? summaryParts.join(" · ")
                  : "Nothing outstanding right now."}
              </p>
              <p className="msh-greeting-identity">
                {plainText(session.fullName)} ·{" "}
                {roleLabel(session.roleKey, session.jobTitle)} ·{" "}
                {session.agencyName}
              </p>
            </section>

            {/* The hero: the home's day leads, above every alert and card
                (founder ruling, 2026-12-23). */}
            {scopedSite && (
              <MobileTrackingHero tracking={tracking} onOpenCategory={openCategory} />
            )}

            {/* T645: a new agency's first steps, until each is done. */}
            <FirstStepsCard
              onOpen={(page) =>
                page !== "Team schedule"
                  ? nav.openPage(page)
                  : nav.openHubTab
                    ? nav.openHubTab("team-schedule")
                    : nav.openPage("Employee Hub")
              }
            />

            {scopedSite && sites.length > 1 && (
              <button
                type="button"
                className="msh-site-chip"
                onClick={() => setView("sites")}
                aria-label={`Current home ${scopedSite.name}. Switch home`}
              >
                <span className="msh-row-main">
                  <strong>{scopedSite.name}</strong>
                  <small>
                    {scopedSite.program} ·{" "}
                    {canReadPlacements(session)
                      ? `${people.length} Individual${people.length === 1 ? "" : "s"}`
                      : PLACEMENTS_NOT_IN_ACCESS}
                  </small>
                </span>
                <ChevronDown size={20} aria-hidden="true" />
              </button>
            )}

            {/* T581: find a person straight from Home. Opens the
                Individuals tab with the cursor in its name search. */}
            {scopedSite && people.length + peopleElsewhere.length > 1 && canReadPlacements(session) && (
              <button
                type="button"
                className="msh-search msh-home-find"
                onClick={() => {
                  setPeopleSearchFocus(true);
                  setView("people");
                }}
              >
                <Search size={20} aria-hidden="true" />
                <span>Find a person</span>
              </button>
            )}

            {/* T561: the same unpublished-week alert the desktop Overview
                shows, for the home in view (schedule managers only — the
                component checks hub.manage_schedule itself). */}
            {scopedSite && (
              <UnpublishedWeekAlert
                sites={[{ id: scopedSite.id, name: scopedSite.name }]}
                onOpenTeamSchedule={() =>
                  nav.openHubTab
                    ? nav.openHubTab("team-schedule")
                    : nav.openPage("Employee Hub")
                }
              />
            )}

            {/* D72/T602: the person's next shift, with Got it. */}
            <UpcomingShiftHome
              session={session}
              sites={workspace.sites}
              onOpenSchedule={() =>
                nav.openHubTab ? nav.openHubTab("schedule") : nav.openPage("Employee Hub")
              }
            />

            {scopedSite && (
              <MobileToday
                tracking={tracking}
                queueItems={homeQueueItems}
                homeName={scopedSite.name}
                onOpenTasks={() => setView("tasks")}
                onOpenMedications={() => setView("health")}
                onOpenQueueItem={openQueueItem}
                onOpenControlledCount={() =>
                  nav.openControlledCounts ? nav.openControlledCounts(scopedSite.id) : nav.openPage("Controlled counts")
                }
                yourShift={ownShiftStrip}
                medWindowAfterMinutes={operatingRules.medWindowAfterMinutes}
                complianceBand={
                  <MobileComplianceBand
                    session={session}
                    workspace={workspace}
                    onOpenCompliance={() => {
                      setHubStartSection("compliance");
                      setView("hub");
                    }}
                    // Founder redesign (2026-12-07): from the Overview a
                    // house opens its detail page (hero + Individuals with
                    // indicators). Switching homes stays on "Switch home".
                    onOpenSite={(id) => nav.openSite(id)}
                  />
                }
              />
            )}

            {/* Open priorities: the list the desktop bell dialog shows,
                for this home (mobile remainders, 2026-12-21). */}
            {scopedSite && nav.openRequirement && (
              <MobileOpenPriorities
                items={homePriorities}
                homeName={scopedSite.name}
                onOpen={(item) => nav.openRequirement?.(item.id)}
                onSeeAll={
                  pageVisible(session, "Requirements")
                    ? () => nav.openPage("Requirements")
                    : undefined
                }
              />
            )}

            {/* Role dashboard (founder redesign, 2026-12-07): the dashboard
                is its own page, not part of the home. One entry opens it. */}
            {roleDashboardKind(session) && (
              <button
                type="button"
                className="msh-row msh-dashboard-entry"
                onClick={() => nav.openPage("Dashboard")}
              >
                <span className="msh-tile-icon" aria-hidden="true">
                  <ChartColumn size={22} />
                </span>
                <span className="msh-row-main">
                  <strong>Dashboard</strong>
                  <small>
                    {roleDashboardKind(session) === "nurse"
                      ? "The clinical picture across your sites"
                      : "Everything under your houses at a glance"}
                  </small>
                </span>
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            )}

            {/* Tasks and People are already on the bottom bar, so the
                grid holds only what the bar does not (the More list). */}
            <div className="msh-grid msh-launcher" aria-label="Open a section">
              {sheetTiles.map((tile) => {
                const Icon = TILE_ICONS[tile.id];
                return (
                  <button
                    key={tile.id}
                    type="button"
                    className="msh-tile"
                    onClick={() => openTile(tile.id)}
                  >
                    <span className="msh-tile-icon" aria-hidden="true">
                      <Icon size={26} />
                    </span>
                    <strong>{tile.label}</strong>
                    <small>{tile.hint}</small>
                    {tile.id === "messages" && messageUnread > 0 && (
                      <span className="msh-badge">
                        {unreadBadgeText(messageUnread)}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {view === "sites" && (
          <div>
            <p className="msh-section-note">
              Everything in the mobile view is scoped to the home you pick.
            </p>
            <MobileHomePicker
              sites={sites}
              agencyName={session.agencyName}
              currentId={scopedSite?.id ?? null}
              onPick={pickSite}
            />
          </div>
        )}

        {view === "mar" && scopedSite && (
          <MobileMar
            api={api}
            session={session}
            people={people}
            logoDataUrl={workspace.branding?.logoUrl ?? null}
            onOpenChart={nav.openPersonChart}
          />
        )}

        {view === "isp" && scopedSite && (
          <MobileIsp
            key={ispKey}
            api={api}
            session={session}
            people={people}
            siteId={scopedSite.id}
            siteName={scopedSite.name}
            site={scopedSite}
            initialPersonId={ispPersonId}
            onOpenChart={nav.openPersonChart}
            onFormActiveChange={setIspFormActive}
          />
        )}

        {view === "health" && scopedSite && (
          <MobileHealth
            api={api}
            session={session}
            people={people}
            onOpenChart={nav.openPersonChart}
            onOpenMedications={() => setView("mar")}
            onOpenSupplyForecast={
              pageVisible(session, "Supply forecast")
                ? () => nav.openPage("Supply forecast")
                : undefined
            }
            onOpenControlledCounts={
              pageVisible(session, "Controlled counts")
                ? () => nav.openPage("Controlled counts")
                : undefined
            }
            onOpenSpending={(person) => openRecordFor("spending", person.id)}
            onOpenCarePlans={(person) => openRecordFor("careplans", person.id)}
            onOpenConsents={(person) => openRecordFor("consents", person.id)}
            onOpenLifeEvents={(person) => openRecordFor("lifeevents", person.id)}
          />
        )}

        {(view === "careplans" || view === "consents" || view === "lifeevents") &&
          (() => {
            const person = recordPerson;
            if (!person) {
              return (
                <p className="msh-empty">
                  Pick an Individual from the Health view to see this
                  section of their chart.
                </p>
              );
            }
            if (view === "careplans") {
              return (
                <MobileCarePlans
                  api={api}
                  session={session}
                  person={person}
                  staffNames={staffNames}
                  onOpenChart={nav.openPersonChart}
                  onBack={() => setView("health")}
                />
              );
            }
            if (view === "consents") {
              return (
                <MobileConsents
                  api={api}
                  session={session}
                  person={person}
                  logoDataUrl={workspace.branding?.logoUrl ?? null}
                  onOpenChart={nav.openPersonChart}
                  onBack={() => setView("health")}
                />
              );
            }
            return (
              <MobileLifeEvents
                api={api}
                session={session}
                person={person}
                onOpenChart={nav.openPersonChart}
                onBack={() => setView("health")}
              />
            );
          })()}

        {view === "quicklog" && scopedSite && (
          <MobileQuickLog
            api={api}
            session={session}
            siteId={scopedSite.id}
            siteName={scopedSite.name}
            site={scopedSite}
            people={people}
            drills={workspace.monthly.drills.filter(
              (drill) => drill.siteId === scopedSite.id,
            )}
            onOpenChart={nav.openPersonChart}
            onOpenMedications={() => setView("mar")}
            onOpenHouseCard={() => setView("housecard")}
            onOpenSpending={(person) => openRecordFor("spending", person.id)}
          />
        )}

        {view === "eventreports" && scopedSite && (
          <MobileEventReports
            key={scopedSite.id}
            api={api}
            session={session}
            siteId={scopedSite.id}
            siteName={scopedSite.name}
            people={people}
          />
        )}

        {/* #604/#608 follow-up: a house-scoped screen asks for its home when
            none is picked, so its address, its name and its row stay put. */}
        {homeAsk && (
          <div>
            <h3 className="msh-pass-title">{homeAsk}</h3>
            <MobileHomePicker
              sites={sites}
              agencyName={session.agencyName}
              currentId={null}
              onPick={(id) => {
                rememberSite(id);
                // The list may have been scrolled; the screen opens at its top.
                startAtTop();
              }}
            />
          </div>
        )}

        {view === "messages" && (
          <MobileMessages
            api={api}
            session={session}
            individuals={workspace.individuals.map((person) => ({
              id: person.id,
              name: person.name,
            }))}
            onOpenIndividual={(individualId) => {
              const person = workspace.individuals.find(
                (row) => row.id === individualId,
              );
              if (person) nav.openPersonChart(person.name);
            }}
            onThreadOpenChange={setMessagesInThread}
            threadId={messageThreadId}
            onThreadChange={changeMessageThread}
            onBackToList={backToMessageList}
          />
        )}

        {view === "scheduling" && (
          <MobileScheduling
            api={api}
            session={session}
            sites={schedSites}
            staff={workspace.staff}
            siteId={schedSite?.id ?? null}
            onSiteChange={setSchedPickId}
            onOpenHubTab={nav.openHubTab}
          />
        )}

        {view === "yourshift" && ownShift.acc && (
          <MobileYourShiftDetail
            acc={ownShift.acc}
            siteName={scopedSite?.name ?? ""}
          />
        )}

        {view === "housecard" && scopedSite && (
          <MobileHouseCard
            api={api}
            session={session}
            logoDataUrl={workspace.branding.logoUrl ?? null}
            siteId={scopedSite.id}
            siteName={scopedSite.name}
            people={people.map((person) => ({
              id: person.id,
              name: person.name,
            }))}
          />
        )}

        {view === "spending" &&
          (() => {
            const person = recordPerson;
            if (!person) {
              return (
                <p className="msh-empty">
                  Pick an Individual from the Health view to see their
                  personal spending.
                </p>
              );
            }
            const personSite = sites.find((site) => site.id === person.siteId);
            return (
              <MobilePersonalSpending
                api={api}
                session={session}
                logoDataUrl={workspace.branding.logoUrl ?? null}
                person={person}
                siteName={personSite?.name ?? ""}
                staffOptions={workspace.staff.map((member) => ({
                  id: member.id,
                  name: member.name,
                }))}
                onBack={() => setView("health")}
                onOpenChart={nav.openPersonChart}
              />
            );
          })()}

        {view === "hub" && (
          <MobileHub
            api={api}
            session={session}
            onOpenFullHub={() => nav.openPage("Employee Hub")}
            onOpenHubTab={nav.openHubTab}
            startSection={hubStartSection}
            onOpenTimeClock={() => setView("timeclock")}
          />
        )}

        {view === "timeclock" && (
          <MobileTimeClock
            store={clockStore}
            session={session}
            sites={workspace.sites}
            phoneClockAllowed={phoneClockCheck}
            clockLocation={clockLocationCheck}
          />
        )}

        {view === "reports" && (
          <MobileReports api={api} session={session} workspace={workspace} />
        )}

        {view === "qa" && scopedSite && (
          <MobileQaReview
            api={api}
            session={session}
            siteId={scopedSite.id}
            siteName={scopedSite.name}
          />
        )}

        {view === "tasks" && (
          <div>
            <p className="msh-section-note">
              Your due and priority work across {session.agencyName}.
            </p>
            <div className="msh-list">
              {queueItems.length === 0 && (
                <p className="msh-empty">Nothing due for you right now.</p>
              )}
              {queueItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="msh-row"
                  onClick={() => openQueueItem(item)}
                >
                  <span className="msh-row-main">
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                    <small className="msh-status-text">
                      {TONE_LABELS[item.tone]}
                      {taskHouseSuffix(item)}
                    </small>
                  </span>
                  <span className="msh-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {view === "people" && scopedSite && (
          <>
            <MobilePeopleList
              people={people}
              elsewhere={peopleElsewhere}
              onPick={(person) => nav.openPersonChart(person.name)}
              emptyText="No Individuals at this home."
              showCount
              searchable
              focusSearch={peopleSearchFocus}
              statusFor={(person) => {
                const [h, m] = centralNowHhmm().split(":").map(Number);
                return personMedStatus({
                  passes: tracking.passes,
                  personId: person.id,
                  nowMinutes: h * 60 + m,
                  windowAfterMinutes: operatingRules.medWindowAfterMinutes,
                });
              }}
            />
            {/* T538: the discharged people of this home, read-only charts. */}
            <MobileDischargedList
              people={dischargedPeople}
              onPick={(person) => nav.openPersonChart(person.name)}
            />
          </>
        )}

        {view === "notifications" && (
          <div>
            <div className="msh-notif-head">
              <p className="msh-section-note">
                <strong className="msh-notif-count" role="status">{unreadLine(unreadCount)}</strong>
                Reminders and updates for you at {session.agencyName}. The
                list updates by itself.
              </p>
              {unreadCount > 0 && (
                <button
                  type="button"
                  className="msh-chip-button"
                  onClick={() =>
                    void markNotificationsRead(
                      notifRows.filter(isUnread).map((row) => row.id),
                    )
                  }
                >
                  Mark all read
                </button>
              )}
            </div>
            {notifTypeCounts.length > 1 && (
              <label className="msh-field">
                <span>Show</span>
                <AppSelect
                  value={typeFilter}
                  onChange={(next) => setNotifType(next as NotificationCategory | "all")}
                  ariaLabel="Show notification type"
                  options={[
                    { value: "all", label: `All types (${notifRows.length})` },
                    ...notifTypeCounts.map((type) => ({ value: type.id, label: `${type.label} (${type.count})` })),
                  ]}
                />
              </label>
            )}
            {notifRows.length > 0 && (
              <div className="msh-notif-tools">
                <label className="msh-search">
                  <Search size={18} aria-hidden="true" />
                  <input
                    type="search"
                    value={noticeQuery}
                    onChange={(event) => setNoticeQuery(event.target.value)}
                    placeholder="Search"
                    aria-label="Search notifications"
                  />
                </label>
                <button
                  type="button"
                  className="msh-chip-button msh-notif-unread"
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((only) => !only)}
                >
                  {unreadOnly && <Check size={18} aria-hidden="true" />}
                  Unread only
                </button>
              </div>
            )}
            <div className="msh-list">
              {notifications.error && (
                <div className="msh-notif-error" role="alert">
                  <p>Couldn&rsquo;t load your notifications.</p>
                  <button
                    type="button"
                    className="msh-chip-button"
                    onClick={() => void refreshNotifications()}
                  >
                    Try again
                  </button>
                </div>
              )}
              {notifRows.length === 0 && notifications.loading && (
                <p className="msh-empty" role="status">Loading notifications…</p>
              )}
              {notifRows.length === 0 && !notifications.loading && !notifications.error && (
                <p className="msh-empty">You&rsquo;re all caught up.</p>
              )}
              {notifRows.length > 0 && shownNotices.length === 0 && (
                <p className="msh-empty" role="status">
                  {noticeQuery.trim()
                    ? "No notifications match your search."
                    : typeFilter === "all" ? "Nothing unread." : "Nothing unread of this type."}
                </p>
              )}
            </div>
            {noticeDays(shownNotices).map((day) => (
            <section key={day.label} className="msh-notif-day" aria-label={day.label}>
              <h2>{day.label}</h2>
              <div className="msh-list">
              {day.groups.map((group) => {
                const row = group.head;
                const unreadIds = group.rows.filter(isUnread).map((member) => member.id);
                const unread = unreadIds.length > 0;
                const many = group.rows.length > 1;
                return (
                  <button
                    key={group.key}
                    type="button"
                    className={`msh-row${unread ? " msh-row-unread" : ""}`}
                    onClick={() => {
                      // T591: a message notice opens its conversation.
                      const threadId = messageNoticeThreadId(row);
                      if (threadId) {
                        // T592/T618 (PR #523 review): through the one
                        // address writer, so the URL names the thread even
                        // when the inbox screen is already the current one.
                        changeMessageThread(threadId);
                        setView("messages");
                      }
                      if (unread) void markNotificationsRead(unreadIds);
                      // T663: an event report notice opens that report.
                      const reportId = eventReportNoticeId(row);
                      if (reportId) nav.openEventReport?.(reportId);
                      // D72: a shift notice opens that shift (staff) or
                      // Team Schedule (schedulers).
                      if (row.type.startsWith("hr.shift_")) {
                        const tab = row.deep_link.startsWith("/hub/team-schedule") ? "team-schedule" : "schedule";
                        rememberShiftFocus(shiftIdFromLink(row.deep_link));
                        if (nav.openHubTab) nav.openHubTab(tab);
                        else nav.openPage("Employee Hub");
                      } else if (row.type.startsWith("hr.open_shift")) {
                        if (nav.openHubTab) nav.openHubTab("open-shifts");
                        else nav.openPage("Employee Hub");
                      } else if (row.type === "med.count_discrepancy") {
                        const siteId = notificationDestination(row.deep_link)?.siteId;
                        if (siteId && nav.openControlledCounts) nav.openControlledCounts(siteId);
                        else nav.openPage("Controlled counts");
                      } else if (row.type === "certificate.submitted") {
                        nav.openPage("Certificates");
                      } else if (row.type === "certificate.approved" || row.type === "certificate.rejected") {
                        setHubStartSection("compliance");
                        setView("hub");
                      } else if (row.type === "document.requested") {
                        setHubStartSection("binder");
                        setView("hub");
                      } else if (row.type.startsWith("appointment.")) {
                        const personId = row.deep_link.match(/^\/plans\/([^#/?]+)/)?.[1];
                        const person = workspace.individuals.find((entry) => entry.id === personId);
                        if (person) nav.openPersonChart(person.name, APPOINTMENTS_TAB_ID);
                      }
                    }}
                  >
                    <span className="msh-row-main">
                      <strong>
                        {row.title}
                        {many ? ` (${group.rows.length} notices)` : ""}
                      </strong>
                      <small>{row.body}</small>
                      <small className="msh-status-text">
                        {unread
                          ? many
                            ? `Unread · ${unreadIds.length} of ${group.rows.length} · `
                            : "Unread · "
                          : ""}
                        {noticeTimeLabel(row.created_at)}
                      </small>
                    </span>
                  </button>
                );
              })}
              </div>
            </section>
            ))}
          </div>
        )}
      </main>

      {showBottomNav && (
        <BottomNavPill
          items={navItems}
          activeId={activeNav}
          taskCount={queueItems.length}
          messageCount={messageUnread}
          onSelect={goNav}
        />
      )}

      {sheetOpen && (
        <MoreSheet
          tiles={sheetTiles}
          messageCount={messageUnread}
          currentTile={currentTile}
          userName={plainText(session.fullName)}
          onTile={openTile}
          onSwitchHome={sites.length > 1 ? () => setView("sites") : undefined}
          onSettings={pageVisible(session, "Settings") ? () => nav.openPage("Settings") : undefined}
          onDesktopView={() => onDesktopView({ view, siteId: scopedSite?.id ?? null })}
          onSignOut={onSignOut}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * The More sheet, on shell screens and (through PlatformBottomNav) on the full
 * pages the shell opens. It lies over whatever is on screen: opening it never
 * moves the person or the address.
 */
export function MoreSheet({
  tiles,
  messageCount = 0,
  currentTile,
  userName,
  onTile,
  onSwitchHome,
  onSettings,
  onDesktopView,
  onSignOut,
  onClose,
}: {
  tiles: MobileTile[];
  /** Unread messages, said on the Messages row. */
  messageCount?: number;
  /** The row for the screen underneath, marked "You are here". */
  currentTile: MobileTileId | "settings" | null;
  userName: string;
  onTile: (id: MobileTileId) => void;
  /** Absent when the person has only one home. */
  onSwitchHome?: () => void;
  /** Absent when the person may not open Settings. */
  onSettings?: () => void;
  onDesktopView: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const closeThen = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <MobileSheet
      title="More"
      backdropLabel="Close more menu"
      closeButton
      onClose={onClose}
      /* T653: signing out was only behind the initials button.
         T778: and then a full scroll below the fold; it stays on screen. */
      foot={
        <button type="button" className="msh-row" onClick={closeThen(onSignOut)}>
          <span className="msh-tile-icon" aria-hidden="true">
            <LogOut size={22} />
          </span>
          <span className="msh-row-main">
            <strong>Sign out</strong>
            <small>Signed in as {userName}</small>
          </span>
        </button>
      }
    >
      <div className="msh-list">
        {tiles.map((tile) => {
          const Icon = TILE_ICONS[tile.id];
          return (
            <button
              key={tile.id}
              type="button"
              className="msh-row"
              aria-current={tile.id === currentTile ? "page" : undefined}
              onClick={closeThen(() => onTile(tile.id))}
            >
              <span className="msh-tile-icon" aria-hidden="true">
                <Icon size={22} />
              </span>
              <span className="msh-row-main">
                <strong>{tile.label}</strong>
                <small>{tile.hint}</small>
                {tile.id === "messages" && messageCount > 0 && (
                  <span className="msh-msg-unread">Unread · {messageCount}</span>
                )}
              </span>
              {tile.id === currentTile && <span className="msh-current">You are here</span>}
              <span className="msh-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          );
        })}
        {onSwitchHome && (
          <button type="button" className="msh-row" onClick={closeThen(onSwitchHome)}>
            <span className="msh-row-main">
              <strong>Switch home</strong>
              <small>Scope everything to another home</small>
            </span>
            <span className="msh-chevron" aria-hidden="true">
              ›
            </span>
          </button>
        )}
        {/* T661: Settings was only behind the initials button. */}
        {onSettings && (
          <button
            type="button"
            className="msh-row"
            aria-current={currentTile === "settings" ? "page" : undefined}
            onClick={closeThen(onSettings)}
          >
            <span className="msh-tile-icon" aria-hidden="true">
              <SettingsIcon size={22} />
            </span>
            <span className="msh-row-main">
              <strong>Settings</strong>
              <small>Your account and your agency&rsquo;s choices</small>
            </span>
            {currentTile === "settings" && <span className="msh-current">You are here</span>}
            <span className="msh-chevron" aria-hidden="true">
              ›
            </span>
          </button>
        )}
        <button type="button" className="msh-row" onClick={closeThen(onDesktopView)}>
          <span className="msh-row-main">
            <strong>Desktop view</strong>
            <small>Use the full desktop layout</small>
          </span>
          <span className="msh-chevron" aria-hidden="true">
            ›
          </span>
        </button>
      </div>
    </MobileSheet>
  );
}
