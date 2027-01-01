import TrainingTemplateSettings from "./features/training/TrainingTemplateSettings";
import AgencyIdentitySettings from "./features/settings/AgencyIdentityFields";
import PublicConsentSigning from "./features/consents/PublicConsentSigning";
import { consentSigningRoute } from "./data/consentSigningLink";
import { centralTodayIso } from "./data/menuRecords";
import Consents from "./features/consents/Consents";
import ConsentsWorkspace from "./features/consents/ConsentsWorkspace";
import { useConsentRegister } from "./features/consents/useConsentRegister";
import { canViewIndividualReadiness, useIndividualReadiness } from "./features/readiness/useIndividualReadiness";
import { IndividualReadinessCompact } from "./features/readiness/IndividualReadinessSummary";
import {
  consentRequirementItems,
  type ConsentScoreInput,
} from "./features/overview/consentCompliance";
import { watchLayout } from "./narrowLayout";
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard,
  Users,
  Building2,
  ListChecks,
  FolderOpen,
  ClipboardCheck,
  ClipboardList,
  ShieldCheck,
  History,
  Settings,
  HelpCircle,
  ChevronDown,
  Search,
  Bell,
  Sparkles,
  Plus,
  UserPlus,
  ArrowRight,
  ArrowUpRight,
  Download,
  Upload,
  Check,
  FileText,
  FileUp,
  FileSearch,
  LockKeyhole,
  X,
  Send,
  CalendarDays,
  Filter,
  CheckCheck,
  BookOpen,
  BadgeCheck,
  LibraryBig,
  CircleAlert,
  ChevronRight,
  RotateCcw,
  PenLine,
  LogOut,
  KeyRound,
  ServerCog,
  Smartphone,
  Trophy,
  ChartColumn,
} from "lucide-react";
import Dashboard from "./Dashboard";
import MobileShell, { shellSites, type ShellView } from "./features/mobile/MobileShell";
import PlatformBottomNav from "./features/mobile/PlatformBottomNav";
import { activeBottomNavForPage, currentTileForPage, tileTarget, type BottomNavId } from "./features/mobile/bottomNav";
import type { MobileTileId } from "./features/mobile/tiles";
import { desktopTargetFor, opensPageFromPhone, PAGE_OVER_SHELL, restoredShellView, shellOwnsRoute, staysOpenInMobileView } from "./features/mobile/desktopSwitch";
import { desktopRouteForPhoneView } from "./features/mobile/phoneRoutes";
import MobileLoading from "./features/mobile/MobileLoading";
import "./features/mobile/mobile.css";
import GlobalSearch from "./components/GlobalSearch";
import NotificationBell from "./features/notifications/NotificationBell";
import NotificationsPanel from "./features/notifications/NotificationsPanel";
import { useWorkspaceNotifications } from "./features/notifications/useWorkspaceNotifications";
import { eventReportNoticeId, notificationDestination } from "./features/notifications/notify";
import EventReportPage from "./features/ger/EventReportPage";
import type { SiteDetailTabId } from "./features/siteDetail/siteTabs";
import { APPOINTMENTS_TAB_ID } from "./features/sectionLinks";
import { rememberShiftFocus, shiftIdFromLink } from "./data/shiftSafeguards";
import { landOnSection, movedByHistory, openAtSection, startAtTop } from "./navigation/scrollPlace";
import { leftBehind, markLeftBehind } from "./navigation/leftBehind";
import { askFirst, leavePage } from "./navigation/leaveGuard";
import { DrawerMenuButton, NavDrawer, setDrawerOpen, WhileDrawerClosed } from "./navigation/NavDrawer";
import ShellReturnButton from "./features/mobile/ShellReturnButton";
import { plainText } from "./data/plainText";
import { arrivalLinkHash, breadcrumbTrail, chartBackLabel, initialPageForHash, isStandaloneHash, OPENED_OVER_SHELL_KEY, parseRouteHash, routeHash, type Route } from "./navigation/routes";
import {
  Avatar,
  Badge,
  Empty,
  FilterBar,
  Modal,
  PageHeading,
  RequirementTable,
  SourceCard,
  formatDate,
  formatDateLong,
} from "./components";
import {
  auditRegisterCsvName,
  categories,
  exportCsv,
  metrics,
} from "./domain";
import type { Plan, Requirement } from "./domain";
import { searchDirectory, searchRequirements } from "./data/search";
import {
  copilotDisclosure,
  copilotEmptyText,
  copilotFallbackText,
  copilotScopeLabel,
  copilotSuggestions,
  peopleInQuestion,
} from "./data/copilot";
import { personLabel } from "./components/personLabel";
import { siteFilterForCreatedRecord } from "./data/siteFilterReveal";
import AuthEntry from "./auth/AuthEntry";
import SetPasswordScreen from "./auth/SetPasswordScreen";
import { canResetStaffPassword, setPasswordRoute } from "./data/passwordRecovery";
import { ComplyRerWordmark } from "./brand/ComplyrerBrand";
import AgencyLogoStep from "./auth/AgencyLogoStep";
import { logoStepSkipped, needsLogoStep, rememberLogoStepSkipped } from "./auth/logoStep";
import ChangePasswordScreen from "./auth/ChangePasswordScreen";
import PendingAgencyScreen from "./auth/PendingAgencyScreen";
import { countSignatures, planSignatureLine } from "./data/planSignatures";
import AcknowledgmentSheet from "./features/AcknowledgmentSheet";
import AddIndividualForm from "./features/AddIndividualForm";
import IntakeWorkspace from "./features/intake/IntakeWorkspace";
import AddSiteForm from "./features/AddSiteForm";
import { CHART_DOCUMENT_MAX_BYTES, CHART_DOCUMENT_MAX_LABEL, CHART_DOCUMENT_TOO_LARGE } from "./data/documentLimits";
import IndividualChart from "./features/IndividualChart";
import { DischargedList } from "./features/discharge/DischargedList";
import {
  defaultOverviewSiteFilter,
  overviewSnapshotLabel,
} from "./features/overview/overviewScope";
import AppointmentsPage from "./features/appointments/AppointmentsPage";
import SiteMonthlyChecks from "./features/SiteMonthlyChecks";
import SiteReviewPanel from "./features/SiteReviewPanel";
import MonthlyDueSettings from "./features/MonthlyDueSettings";
import { AgencyAdminRules } from "./features/AgencyRulesPanel";
import { SettingsDiscoverySection } from "./features/SettingsDiscovery";
import type { SettingsDiscoveryTarget } from "./features/settingsDiscoveryLinks";
import AgencySettings from "./features/settings/AgencySettings";
import RecognitionPage from "./features/recognition/RecognitionPage";
import Disclosure from "./components/Disclosure";
import { ConfirmDialogHost } from "./components/ConfirmDialog";
import { ToastHost, showToast } from "./components/AppToast";
import BrandLoader from "./components/BrandLoader";
import { lazyPage } from "./navigation/pageImport";
import AgencyLogoSettings, { AgencyMark } from "./features/AgencyLogoSettings";
import ProfileSignatureSection from "./features/signatures/ProfileSignatureSection";
import SignatureSettingsSection from "./features/signatures/SignatureSettingsSection";
import HousePhoneClockSettings from "./features/settings/HousePhoneClockSettings";
import HouseGpsPinSettings from "./features/settings/HouseGpsPinSettings";
import { seesHousePhoneClock } from "./data/housePhoneClock";
import { DeleteAccountSection } from "./features/settings/DeleteAccountSection";
import OperatorAiSettings from "./features/operator/OperatorAiSettings";
import DocumentUploadCard from "./features/documents/DocumentUploadCard";
import ExtractionReviewPage from "./features/documents/ExtractionReviewPage";
import ExpiryNote from "./features/documents/ExpiryNote";
import { readContentWarning } from "./features/documents/documentContent";
import { FILED_DOCUMENT_KINDS } from "./data/documentFiling";
import type { DocumentKind } from "./data/types";
import { documentDateLabel, documentMatches, versionsOf } from "./features/documents/documentRecords";
import DocumentFileActions, { ContentWarning, EarlierNameNote } from "./features/documents/DocumentFileActions";
import PipelineGrantsControl from "./features/roles/PipelineGrantsControl";
import { DISCHARGE_GRANT_KEYS, INTAKE_GRANT_KEYS, PAYROLL_GRANT_KEYS, PROTECTED_VALUE_GRANT_KEYS, STAFF_ASSIGNMENT_GRANT_KEYS, TIME_EXCEPTION_GRANT_KEYS, TIMECLOCK_GRANT_KEYS, TRANSFER_GRANT_KEYS } from "./data/ispConfiguration";
import {
  canReviewDocuments,
} from "./features/documents/documents";
import { downloadBlob } from "./data/openFile";
import {
  buildComplianceReportPdf,
  complianceReportPdfName,
} from "./pdf/complianceReportPdf";
// LIFEPATH-P2-IMPORT (training engine)
import StaffCompliancePage from "./features/training/StaffCompliancePage";
// LIFEPATH-P3-IMPORT (delegation forms)
import DelegationsPage from "./features/delegations/DelegationsPage";
const QaAuditsPage = lazyPage(() => import("./features/qa/QaAuditsPage"));
const RoleDashboardPage = lazyPage(() => import("./features/dashboards/RoleDashboardPage"));
const ScoresGuidePage = lazyPage(() => import("./features/scoresGuide/ScoresGuidePage"));
// LIFEPATH-P4-IMPORT (certificates)
import { Award, ShieldAlert } from "lucide-react";
import { chartAccessNotice, sheetAccessNotice, siteAccessNotice, staffAccessNotice, type AccessNotice } from "./features/access/accessNotice";
import { ActivityLog } from "./features/ActivityLog";
import ActivityTabs from "./features/ActivityTabs";
import CertificateManager from "./features/certificates/CertificateManager";
const CommandCenter = lazyPage(() => import("./components/CommandCenter"));
import StaffCertificatesModal from "./features/certificates/StaffCertificatesModal";
// LIFEPATH-P5-IMPORT (HM weekly checklist)
import HmWeeklyChecklistPage from "./features/hmChecklist/HmWeeklyChecklistPage";
import ChecklistAssigner from "./features/hmChecklist/ChecklistAssigner";
// LIFEPATH-P6-IMPORT (med inventory)
import { ClipboardList as ControlledCountNavIcon } from "lucide-react";
import { Pill as MedInventoryNavIcon } from "lucide-react";
import { ClipboardPlus as MedOrdersNavIcon } from "lucide-react";
import ControlledCountsPage from "./features/controlledCounts/ControlledCountsPage";
import MedInventoryPage from "./features/medInventory/MedInventoryPage";
import MedicationOrdersPage from "./features/medicationOrders/MedicationOrdersPage";
// LIFEPATH-P7-IMPORT (mileage tracking)
import { CarFront as MileageNavIcon } from "lucide-react";
import MileagePage from "./features/mileage/MileagePage";
import ReportLibraryPage from "./features/reports/ReportLibraryPage";
import { rememberPrint } from "./data/printChoices";
// HR-EMPLOYEE-HUB (2026-09-16)
import { Briefcase } from "lucide-react";
import EmployeeHubPage from "./features/employeeHub/EmployeeHubPage";
// SCHEDULING-TAB (2026-10-28): manager Scheduling page — Right Now + coverage.
import { CalendarClock } from "lucide-react";
import SchedulingPage from "./features/scheduling/SchedulingPage";
// MESSAGING: staff-to-staff internal messaging (auditors excluded by design).
import { MessageSquare } from "lucide-react";
import MessagesPage from "./features/messaging/MessagesPage";
import { messageNoticeThreadId, unreadBadgeText } from "./features/notifications/notify";
import { useMessageUnread } from "./features/messaging/useMessageUnread";
import SiteDetailPage from "./features/siteDetail/SiteDetailPage";
import SitesList, { programSiteCountLabel } from "./features/sites/SitesList";
import IdleSession from "./security/IdleSession";
import IdleTimeoutSettings from "./features/settings/IdleTimeoutSettings";
import HelpPage from "./features/help/HelpPage";
import QaAuditorGrantControl from "./features/QaAuditorGrantControl";
import { canManageQaAuditorGrants } from "./data/qaAuditorGrant";
import AssignRoleControl from "./features/AssignRoleControl";
import InviteMemberForm from "./features/InviteMemberForm";
import OperatorHome from "./features/operator/OperatorHome";
import OperatorAgencies from "./features/operator/OperatorAgencies";
import OperatorSettings from "./features/operator/OperatorSettings";
import OperatorBottomNav from "./features/operator/OperatorBottomNav";
import { OPERATOR_NAV } from "./features/operator/operatorNav";
import ResetPasswordControl from "./features/ResetPasswordControl";
import SignInLockControl from "./features/SignInLockControl";
import StaffAccountControl from "./features/StaffAccountControl";
import StaffStatusBadge from "./features/StaffStatusBadge";
import {
  canDeactivateStaff,
  everyStaff,
  noDeactivatedText,
  staffAccountStatus,
  staffForFilter,
  type StaffStatusFilter,
} from "./data/staffDeactivation";
import { canUnlockSignIn } from "./data/signInLockout";
import RolesAccessPage from "./features/RolesAccessPage";
import { useData } from "./data/DataProvider";
import FamilyView from "./features/family/FamilyView";
import { furthestReminderDay } from "./data/rules";
import { useOperatingRules } from "./features/employeeHub/useOvertimeLines";
import { individualsInScope } from "./data/siteCapacity";
import { individualsAtSite, isAgencyWideViewer, packetsVisibleTo, personalQueue, requirementsVisibleTo, sitesVisibleTo, staffVisibleTo, type PersonalWorkItem } from "./data/dashboard";
import { taskTarget } from "./data/taskQueue";
import StaffAssignmentsControl from "./features/roles/StaffAssignmentsControl";
import StaffAssignmentsDialog from "./features/roles/StaffAssignmentsDialog";
import { canResetSampleWorkspace } from "./data/workspaceReset";
import { openRequirementCounts } from "./data/openRequirements";
import { can, defaultLandingPage, pageVisible, roleLabel } from "./data/status";
import { REQUIREMENT_STATUS_TABS, matchesStatusTab } from "./data/statusTabs";
import { canSeeRenewals, renewalBadge } from "./data/planStack";
import type { PacketDetail } from "./data/types";
import DemoBanner from "./demo/DemoBanner";
import DemoTour from "./demo/DemoTour";
import { DEMO_TOUR_SEEN_KEY, isDemoSession } from "./demo/tourSteps";
// KIOSK-TIME-CLOCK (2026-09-16): standalone punch-only page, no app shell.
import KioskClockPage from "./features/kiosk/KioskClockPage";
import { StaffReadinessLoaderCell } from "./features/readiness/ReadinessVerdict";
import { requirementListEmpty, scopeHomesText } from "./data/emptyScope";
import type { ChartPerson } from "./navigation/routes";

const KIOSK_HASH_PREFIX = "#/clock/k/";

/**
 * Extract the kiosk token from a location hash, or null when the hash is
 * not a kiosk route. Empty tokens count as invalid (the page shows its
 * friendly error screen).
 */
function kioskTokenFromHash(hash: string): string | null {
  if (!hash.startsWith(KIOSK_HASH_PREFIX)) return null;
  return decodeURIComponent(hash.slice(KIOSK_HASH_PREFIX.length));
}
function download(name: string, body: string, type = "text/csv;charset=utf-8") {
  downloadBlob(name, new Blob([body], { type }));
}
/**
 * Recovery card shown when a workspace load stays unsettled past the
 * stall threshold (see src/data/loadWatchdog.ts): same login-card pattern
 * as the "Could not open the workspace" error card, so a wedged session
 * restore or workspace request is escapable instead of an endless
 * spinner.
 *
 * F-621-1: Try again loads the page afresh. Asking again in the same page
 * cannot recover: when the sign-in client never finished starting, every call
 * waits on it, and when only the first load hung, `loading` stays set because
 * that load is what clears it. Nothing is open yet, so a fresh page loses
 * nothing, and the address keeps the screen.
 */
function WorkspaceStallCard({ onSignOut }: { onSignOut: () => void }) {
  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>Still loading</h1>
        <p role="alert">
          This is taking longer than usual. Your connection or session may be stuck.
        </p>
        <button className="button primary full" type="button" onClick={() => window.location.reload()}>
          <RotateCcw size={16} /> Try again
        </button>
        <div className="login-demo">
          <button type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
export default function App() {
  const { session, loading, api, restored, signOut } = useData();
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const signedInUserId = useRef<string | null>(null);
  useEffect(() => {
    const current = session?.userId ?? null;
    if (signedInUserId.current && !current) {
      const currentHash = window.location.hash;
      // T499: no standalone token page (consent signing, set-password,
      // kiosk, activation links) is ever cleared when a staff session ends —
      // a signer mid-packet on a shared device stays on their page.
      if (currentHash && !isStandaloneHash(currentHash)) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        setHash("");
      }
      markLeftBehind(true);
    } else if (current) markLeftBehind(false);
    signedInUserId.current = current;
  }, [session?.userId]);
  // T822: Back on the sign-in page returned to an address the last person had
  // open, and the next one to sign in landed there. Those entries lose their
  // address; a link followed on the sign-in page keeps its own.
  const signedOut = !loading && !session;
  useEffect(() => {
    if (!signedOut) return;
    const forget = () => {
      const address = window.location.hash;
      if (!leftBehind() || !movedByHistory() || !address || isStandaloneHash(address)) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setHash("");
    };
    window.addEventListener("popstate", forget);
    return () => window.removeEventListener("popstate", forget);
  }, [signedOut]);
  // T495: every set-password address opens the set-password page — a
  // cut-short or malformed token gets a plain explanation there, never the
  // bare Sign in page.
  const recovery = setPasswordRoute(hash);
  if (recovery) return <SetPasswordScreen key={hash} token={recovery.token} />;
  // T499: every consent-signing address opens the signing page, outside the
  // session-keyed workspace, so a staff sign-in or sign-out in the same tab
  // can neither reroute the signer nor wipe what they have entered. A
  // cut-short or malformed link gets a plain explanation there, never the
  // staff Sign in page.
  const consentRoute = consentSigningRoute(hash);
  if (consentRoute) return <PublicConsentSigning key={consentRoute.token} route={consentRoute} />;
  // The idle clock wraps the workspace only: a signer on a page above keeps
  // what they have entered when the staff session behind it ends (T499).
  if (!session) return <WorkspaceApp key="signed-out" />;
  return (
    <IdleSession
      key={`${session.agencyId}:${session.userId}`}
      api={api}
      agencyId={session.agencyId}
      restored={restored ?? true}
      onSignOut={signOut}
    >
      <WorkspaceApp />
    </IdleSession>
  );
}

function WorkspaceApp() {
  const {
    session,
    viewer,
    workspace,
    loading,
    loadStalled,
    error,
    api,
    refresh,
    signOut,
    deleteAccount,
    usingHostedBackend,
  } = useData();
  const operating = useOperatingRules(session);
  // Activity-log search asks the server (the page itself lists only the
  // newest entries). Stable per api/session so the search effect settles.
  const activitySearch = useMemo(
    () =>
      api?.searchActivity && session
        ? (text: string) => api.searchActivity!(session, text)
        : undefined,
    [api, session],
  );
  // T148: the page reads its own latest entries (same shared reader).
  const activityLoad = useMemo(
    () =>
      api?.listActivity && session
        ? () => api.listActivity!(session)
        : undefined,
    [api, session],
  );
  // CONSENT SCORE (founder decision, 2026-11-02): the consent register
  // feeds the compliance scores below; its state is adapted to a
  // ConsentScoreInput once the visible sites are known (after the
  // workspace gate). Until it is ready, composites withhold their
  // consent-inclusive verdicts rather than present partial figures.
  const consentRegisterState = useConsentRegister();
  // D63: the one Individual readiness computation, shared with every surface.
  const readinessOf = useIndividualReadiness();
  // T171: start on the page the address names, so the visibility gate
  // below judges the requested page instead of a placeholder Overview.
  const [page, setPage] = useState(() => initialPageForHash(window.location.hash));
  // PCSP-DOCUMENTS-MOUNT (2026-11-12): the upload card hands a finished
  // extraction to the review page through this selection; null shows the
  // review queue itself.
  // F-541-1: the address names the open review, so a link or reload reopens it.
  const [extractionUploadId, setExtractionUploadId] = useState<string | null>(
    () => parseRouteHash(window.location.hash)?.uploadId ?? null,
  );
  const notifications = useWorkspaceNotifications();
  // MESSAGING: unread total for the nav badge + chart deep-link focus.
  const messageUnread = useMessageUnread();
  // T592: the open conversation, read from and written to the address
  // (#/messages/<threadId>); null = the conversation list.
  const [messageThreadId, setMessageThreadId] = useState<string | null>(
    () => parseRouteHash(window.location.hash)?.threadId ?? null,
  );
  // The home the Controlled counts page is on (#/controlled-counts/<siteId>).
  const [countSiteId, setCountSiteId] = useState<string | null>(null);
  // PERSONAL-COMPLIANCE: deep-link into the Employee Hub's My Compliance
  // tab from the dashboards' personal compliance card/strip.
  // T171 tab leg: a reload or a link naming a hub tab (#/hub/payroll)
  // opens on that tab; the hub writes its tab back into the address.
  const [hubFocusTab, setHubFocusTab] = useState<string | null>(
    () => parseRouteHash(window.location.hash)?.hubTab ?? null,
  );
  // SETTINGS-DISCOVERY: a hub deep-link may also name a subview inside
  // the tab (the Binder Board's "templates" view, where the binder
  // template editor lives). Set only by the Settings discovery links,
  // alongside hubFocusTab, and consumed/cleared with it on hub mount.
  const [hubFocusSubview, setHubFocusSubview] = useState<string | null>(null);
  // T571: a person's assignments (Staff page) lead to their binder.
  const [hubFocusStaff, setHubFocusStaff] = useState<string | null>(null);
  const openMyCompliance = () => {
    setHubFocusTab("compliance");
    navigate("Employee Hub");
  };
  const [site, setSite] = useState("All sites");
  // Wave 6 item 6: the Overview site filter preset lives in an effect
  // below (after the session-change reset, so the preset wins).
  const [status, setStatus] = useState("All statuses");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modal, setModal] = useState<string | null>(null);
  // LIFEPATH-P4 (certificates): staff-profile certificates modal state +
  // per-staff expiring-soon badges on the Staff page.
  // Page audit 2026-12-01: role and password controls open per person
  // from the Staff table's Access column instead of sitting in every row.
  const [accessStaffId, setAccessStaffId] = useState<string | null>(null);
  // T803: whose assignments the address names (#/staff/<id>/assignments).
  const [assignmentsStaffId, setAssignmentsStaffId] = useState<string | null>(
    () => parseRouteHash(window.location.hash)?.staffId ?? null,
  );
  const [staffStatusFilter, setStaffStatusFilter] = useState<StaffStatusFilter>("current");
  const [certStaff, setCertStaff] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [certAlerts, setCertAlerts] = useState<Record<string, number>>({});
  const [addPersonSiteId, setAddPersonSiteId] = useState<string | null>(null);
  // The Individual whose chart is open, by ID: two people may share a name.
  const [chartPersonId, setChartPersonId] = useState<string | null>(null);
  // Wave 6 item 2: a pending chart section deep-link (e.g. the mobile
  // "Med count & supply" row opens the chart AT the medication board).
  const [chartSection, setChartSection] = useState<string | null>(null);
  // T837: the month an equipment check is owed for, when a task opened the chart.
  const [chartMonth, setChartMonth] = useState<string | undefined>();
  // T837: the home panel a task opened on Sites & programs.
  const [siteTask, setSiteTask] = useState<{ siteName: string; section: string; monthKey?: string } | null>(null);
  useEffect(() => {
    if (siteTask && page === "Sites & programs") return openAtSection(siteTask.section);
  }, [siteTask, page]);
  const [detailSiteId, setDetailSiteId] = useState<string | null>(null);
  // T663: the event report (GER) the address names.
  const [eventReportId, setEventReportId] = useState<string | null>(
    () => parseRouteHash(window.location.hash)?.reportId ?? null,
  );
  const [siteStartTab, setSiteStartTab] = useState<SiteDetailTabId | undefined>();
  // Where a house's Back button returns: the Overview or Dashboard when
  // the house was entered from there, otherwise Sites & programs.
  const [siteReturnPage, setSiteReturnPage] = useState<string | null>(null);
  // NAV-AUDIT: a chart/site address waiting for the workspace to load.
  const [pendingRoute, setPendingRoute] = useState<Route | null>(null);
  // Admission upgrade: why an address did not open (never a silent redirect).
  const [accessNotice, setAccessNotice] = useState<AccessNotice | null>(null);
  // Where a chart's Back button returns: the page (and site) it was opened from.
  const [chartReturn, setChartReturn] = useState<{ page: string; siteId: string | null } | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [packet, setPacket] = useState<PacketDetail | null>(null);
  // F-541-1: a sheet's address waiting for the workspace to load.
  const [pendingSheetId, setPendingSheetId] = useState<string | null>(null);
  const [globalQuery, setGlobalQuery] = useState("");
  // Header search dropdown visibility is explicit state: it used to be a
  // pure function of the query text, so it stayed rendered (over unrelated
  // pages) until the query was manually cleared (batch 13).
  const [searchOpen, setSearchOpen] = useState(false);
  const [logoStepDoneFor, setLogoStepDoneFor] = useState<string | null>(null);
  // Mobile shell view mode: "auto" follows the viewport width, "mobile" and
  // "desktop" are the user's explicit picks (persisted). forceDesktop covers
  // a single deep-link out of the shell into a full desktop page.
  const [viewMode, setViewMode] = useState<"auto" | "mobile" | "desktop">(
    () => {
      try {
        const stored = window.localStorage.getItem("complyrer.viewMode");
        return stored === "mobile" || stored === "desktop" ? stored : "auto";
      } catch {
        return "auto";
      }
    },
  );
  const [narrowViewport, setNarrowViewport] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 860px)").matches,
  );
  const [forceDesktop, setForceDesktop] = useState(false);
  useEffect(() => watchLayout(document.body), []);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 860px)");
    const onChange = (event: MediaQueryListEvent) =>
      setNarrowViewport(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  const pickViewMode = (mode: "mobile" | "desktop") => {
    setViewMode(mode);
    setForceDesktop(false);
    try {
      window.localStorage.setItem("complyrer.viewMode", mode);
    } catch {
      // Storage unavailable — the pick still applies for this session.
    }
  };
  // The platform owner has no homes or shifts: the operator pages are
  // responsive, so a phone gets those instead of the care-staff shell.
  const mobileActive =
    !session?.platformAdmin &&
    !forceDesktop &&
    (viewMode === "mobile" || (viewMode === "auto" && narrowViewport));
  // The desktop layout is showing in a mobile context when it deep-links
  // under the mobile pick (forceDesktop), under the mobile pick at desktop
  // width, or at a phone-width viewport with no explicit pick ("auto"):
  // there the sidebar starts collapsed and the platform bottom navigation
  // renders (see the app-shell branch below). An explicit "desktop" pick
  // is an escape hatch and always wins — at phone width it gets the true
  // desktop layout, with no mobile context, exactly as picked.
  const inMobileContext =
    viewMode === "mobile" || (viewMode === "auto" && narrowViewport);
  // T658: where the phone shell can open its own addresses (#/health, …).
  const phoneLayout = inMobileContext && !session?.platformAdmin;
  const phoneLayoutRef = useRef(phoneLayout);
  phoneLayoutRef.current = phoneLayout;
  const settlePhoneAddress = useRef<(address: Route) => void>(() => {});
  settlePhoneAddress.current = ({ shellView, individualId }) => {
    if (!session || !shellView) return;
    const route = desktopRouteForPhoneView(
      shellView,
      {
        canPage: (next) => pageVisible(session, next),
        landingPage: defaultLandingPage(session),
      },
      individualId,
    );
    if (route.page === "Individual chart") {
      // T795: resolved like any chart link, once the workspace has the person.
      setPage("Individuals");
      setPendingRoute(route);
    } else setPage(route.page);
    if (route.hubTab) setHubFocusTab(route.hubTab);
    window.history.replaceState(null, "", routeHash(route));
  };
  // A desktop page opened from the phone shell (a tile, a task, the
  // bottom nav): the top bar carries the way back to the shell.
  const returnToShell =
    forceDesktop && (viewMode === "mobile" || narrowViewport);
  // Where the platform bottom navigation should land the shell when the
  // user taps a destination on a desktop-layout page. The shell reads
  // this once at mount; it remounts on every return from a deep link.
  const [shellStart, setShellStart] = useState<{
    view: ShellView;
  }>(() => ({
    // T171 shell leg: a reload comes back to the shell screen it left
    // (kept in the reloaded entry's history.state, see restoredShellView).
    view: (restoredShellView(window.history.state) as ShellView | null) ?? "home",
  }));
  // The restored screen is a one-time start: once the shell has rendered
  // with it, later returns to the shell start from their own intent (the
  // Home return, the bottom nav, the view switch) exactly as before.
  const shellRestorePending = useRef(shellStart.view !== "home");
  const shellRendered = mobileActive && !!session && !!workspace;
  useEffect(() => {
    if (!shellRendered || !shellRestorePending.current) return;
    shellRestorePending.current = false;
    setShellStart((current) => ({ ...current, view: "home" }));
  }, [shellRendered]);
  // Unsaved typing on the page is asked about before anything changes. The
  // menu and the open dialog step aside, so Keep editing shows the form.
  function asksFirst(again: () => void): boolean {
    if (!askFirst(again)) return false;
    setDrawerOpen(false);
    setModal(null);
    return true;
  }
  // The phone's own screens give way to a full page before navigate() runs, so
  // those moves ask as a whole.
  const leaving =
    <Args extends unknown[]>(move: (...args: Args) => void) =>
    (...args: Args) =>
      leavePage(() => move(...args));
  function leaveAndSignOut() {
    if (!asksFirst(() => void signOut())) void signOut();
  }
  const goShellDestination = (id: Exclude<BottomNavId, "more">) => {
    if (asksFirst(() => goShellDestination(id))) return;
    // The Dashboard tab opens the Dashboard page itself (PR #430) — it is
    // a platform page, so the pill stays on the page layout.
    if (id === "dashboard") {
      navigate("Dashboard");
      return;
    }
    setShellStart({
      view:
        id === "tasks"
          ? "tasks"
          : id === "people"
            ? "people"
            : "home",
    });
    // Like a More row: the page keeps its own entry, so Back returns to it.
    window.history.pushState(null, "", window.location.hash);
    giveAddressToShell();
    if (viewMode === "desktop") pickViewMode("mobile");
    else setForceDesktop(false);
  };
  // A screen picked in the More sheet over a full page. The page keeps its
  // own history entry, so Back returns to it.
  const openShellFromPage = (view: ShellView) => {
    if (asksFirst(() => openShellFromPage(view))) return;
    setShellStart({ view });
    setMessageThreadId(null);
    window.history.pushState(null, "", window.location.hash);
    giveAddressToShell();
    setForceDesktop(false);
  };
  const openTileFromPage = (id: MobileTileId) => {
    if (asksFirst(() => openTileFromPage(id))) return;
    const target = tileTarget(id, (next) => pageVisible(session!, next));
    if ("view" in target) {
      openShellFromPage(target.view as ShellView);
      return;
    }
    if (target.hubTab) setHubFocusTab(target.hubTab);
    navigate(target.page);
  };
  // The full page a My Tasks row opened (null = none): the bottom nav keeps
  // Tasks marked there. A task's chart used to mark People instead.
  const [taskPage, setTaskPage] = useState<string | null>(null);
  const [operatorAgencyId, setOperatorAgencyId] = useState<string | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const demoMode = isDemoSession(session);
  const searchRef = useRef<HTMLInputElement>(null);
  const [evidence, setEvidence] = useState("");
  const [formError, setFormError] = useState("");
  const [confirm, setConfirm] = useState<null | {
    title: string;
    body: string;
    action: string;
    run: () => void;
  }>(null);
  const [editDraft, setEditDraft] = useState<null | {
    title: string;
    ownerUserId: string;
    due: string;
    frequency: string;
  }>(null);
  const [copilotQuestion, setCopilotQuestion] = useState("");
  const [answer, setAnswer] = useState<{
    text: string;
    items: Requirement[];
    /** The Individuals the question could mean, for the person asking to choose from. */
    people?: { id: string; label: string; question: string }[];
  } | null>(null);
  const [auditCategory, setAuditCategory] = useState("All categories");
  const [auditPerson, setAuditPerson] = useState("All individuals");
  const [auditOwner, setAuditOwner] = useState("All staff");
  const [auditFrom, setAuditFrom] = useState("2026-09-01");
  const [auditTo, setAuditTo] = useState("2026-09-30");
  // KIOSK-TIME-CLOCK: track the raw hash so the kiosk page mounts/unmounts
  // as a standalone screen without touching the app's own hash routing.
  const [kioskHash, setKioskHash] = useState(() => window.location.hash);
  useEffect(() => {
    setModal(null);
    setPacket(null);
    setSelectedId(null);
    setChartPersonId(null);
    setDetailSiteId(null);
    setPlan(null);
    setSite("All sites");
  }, [session?.userId]);
  // Wave 6 item 6: once the workspace loads, the Overview site filter
  // starts scoped to the viewer's single home when they have exactly
  // one (a house manager should not land on an agency-wide "All sites"
  // preset). Declared AFTER the session-change reset above so the
  // preset wins on sign-in; applied once per user, and any later
  // manual change is left alone.
  const sitePresetFor = useRef<string | null>(null);
  useEffect(() => {
    if (!session || !workspace) return;
    if (sitePresetFor.current === session.userId) return;
    sitePresetFor.current = session.userId;
    setSite(
      defaultOverviewSiteFilter(
        sitesVisibleTo(session, workspace.sites, workspace.staff, workspace.assignmentSiteIds).map(
          (row) => row.name,
        ),
      ),
    );
  }, [session, workspace]);
  // Only the explicit demo action starts a tour; ordinary sign-in stays direct.
  useEffect(() => {
    if (!demoMode) return;
    try {
      if (window.sessionStorage.getItem("complyrer-start-tour")) {
        window.sessionStorage.removeItem("complyrer-start-tour");
        setTourOpen(true);
      }
    } catch {
      /* The tour remains available from the demo banner. */
    }
  }, [demoMode]);
  function closeTour() {
    setTourOpen(false);
    try {
      window.localStorage.setItem(DEMO_TOUR_SEEN_KEY, "1");
    } catch {
      /* tour simply won't auto-start next time */
    }
  }
  // LIFEPATH-P4 (certificates): preload expiring-soon badges for the Staff page.
  useEffect(() => {
    if (!session) return;
    if (page !== "Staff") return;
    if (!can(session, "hr.view_staff") && !can(session, "certificates.manage"))
      return;
    let cancelled = false;
    (async () => {
      try {
        const soon = await api.certificatesExpiringSoon(
          furthestReminderDay(operating.certificationReminderDays),
        );
        if (cancelled) return;
        const alerts: Record<string, number> = {};
        for (const row of soon) {
          const prev = alerts[row.userId];
          if (prev === undefined || row.daysRemaining < prev) {
            alerts[row.userId] = row.daysRemaining;
          }
        }
        setCertAlerts(alerts);
      } catch {
        /* badges are best-effort; the Certificates page reports errors */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, page, api, operating.certificationReminderDays]);
  useEffect(() => {
    if (!session) return;
    const address = parseRouteHash(window.location.hash);
    if (address?.shellView) {
      // T658: the address names a phone screen. The phone shell reads it
      // itself, so only the page behind the shell settles here; a computer
      // opens the matching desktop page instead.
      if (phoneLayout) {
        if (!pageVisible(session, page)) setPage(defaultLandingPage(session));
      } else settlePhoneAddress.current(address);
      return;
    }
    if (!pageVisible(session, page)) {
      // NAV-AUDIT: a refused direct URL is replaced (not stacked), so the
      // address bar shows where the user actually is and Back does not
      // bounce them into the refused page again.
      const landing = defaultLandingPage(session);
      setPage(landing);
      window.history.replaceState(null, "", routeHash({ page: landing }));
    } else if (!window.location.hash && page !== "Individual chart" && page !== "Site detail") {
      // The first page after sign-in gets its address too.
      window.history.replaceState(null, "", routeHash({ page }));
    }
  }, [session, page, phoneLayout]);
  // A link that names a page, opened at phone width (on arrival or while
  // the shell is up), opens that page under the top bar's "Home" return
  // instead of stopping on the shell's home picker.
  // T171: the shell keeps a desktop page's old address while it is up (the
  // window went narrow over it), so a plain reload there comes back to the
  // shell. A reload of a page OPENED OVER the shell (#/hub from a tile) is
  // read as a link, so it comes back to that page. The tab remembers which
  // case it is in (OPENED_OVER_SHELL_KEY, kept in step with returnToShell
  // below). Read once on the first render, before any effect clears it.
  const arrivalHash = useRef<string | null>(null);
  if (arrivalHash.current === null) {
    let openedOverShell = false;
    try {
      openedOverShell = window.sessionStorage.getItem(OPENED_OVER_SHELL_KEY) === "1";
    } catch {
      // Storage unavailable — a reload comes back to the shell.
    }
    arrivalHash.current = arrivalLinkHash(
      window.location.hash,
      (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type,
      openedOverShell,
    );
  }
  // Cleared only when a page over the shell actually closes (true → false),
  // never on mount: WorkspaceApp remounts when the session is restored
  // (it is keyed on the user), and a mount-time clear would wipe the
  // marker before the restored instance reads it.
  const wasReturnToShell = useRef(returnToShell);
  useEffect(() => {
    const closed = wasReturnToShell.current && !returnToShell;
    wasReturnToShell.current = returnToShell;
    try {
      if (returnToShell) window.sessionStorage.setItem(OPENED_OVER_SHELL_KEY, "1");
      else if (closed) window.sessionStorage.removeItem(OPENED_OVER_SHELL_KEY);
    } catch {
      // Storage unavailable — reloads fall back to the shell.
    }
  }, [returnToShell]);
  const returnToPhoneHome = () => {
    if (asksFirst(returnToPhoneHome)) return;
    setShellStart({ view: "home" });
    giveAddressToShell();
    setForceDesktop(false);
  };
  const openMobileView = () => {
    const stays = staysOpenInMobileView(page);
    if (!stays && asksFirst(openMobileView)) return;
    pickViewMode("mobile");
    if (stays) setForceDesktop(true);
  };
  // An explicit return to the shell (the top bar's Home, the bottom nav)
  // gives the address back to the shell: the shell stands in for the
  // landing page (opensPageFromPhone keeps the landing page in the shell),
  // so the address names what is on screen and a reload stays on the
  // shell. This is deliberately NOT tied to the layout flipping to the
  // shell: a desktop window that goes narrow for a moment (a resize, a
  // rotated tablet, a full-page screenshot) must come back to the page
  // and address it had, such as an open chart.
  const giveAddressToShell = () => {
    if (!session) return;
    const landing = defaultLandingPage(session);
    setPage(landing);
    const shellHash = routeHash({ page: landing });
    if (window.location.hash !== shellHash) {
      window.history.replaceState(window.history.state, "", shellHash);
    }
  };
  useEffect(() => {
    if (!session) return;
    // true: the address opened a page over the shell; false: it stays in
    // the shell; null: not at phone width.
    const openFromPhone = (hash: string): boolean | null => {
      const phone = viewMode === "mobile" || (viewMode === "auto" && narrowViewport);
      if (!phone) return null;
      const route = parseRouteHash(hash);
      // T592/T618: Back (or a link) onto a conversation address, from a
      // desktop page opened over the shell (a chart opened from a thread),
      // returns to the phone inbox that owns that address.
      // T653: the phone has its own Scheduling screen, which owns this
      // address: a link, a reload or Back opens it, not the desktop page.
      if (
        shellOwnsRoute(route?.page) ||
        (route?.page === "Scheduling" && pageVisible(session, "Scheduling"))
      ) {
        setForceDesktop(false);
        return false;
      }
      if (
        opensPageFromPhone({
          routePage: route?.page ?? null,
          landingPage: defaultLandingPage(session),
          canPage: (next) => pageVisible(session, next),
        })
      ) {
        setForceDesktop(true);
        return true;
      }
      // T658: a phone screen's own address, followed while a full page is
      // open over the shell, reopens the shell, which reads the address.
      // (Back onto one of the shell's entries is the T727 handler below.)
      if (route?.shellView) setForceDesktop(false);
      return false;
    };
    if (arrivalHash.current) {
      if (openFromPhone(arrivalHash.current) === false) {
        // The arrival address stays in the shell, so no page is open over
        // it; drop a marker left behind (e.g. by a sign-out).
        try {
          window.sessionStorage.removeItem(OPENED_OVER_SHELL_KEY);
        } catch {
          // Storage unavailable — nothing to clear.
        }
      }
      arrivalHash.current = "";
    }
    const onHashChange = () => {
      openFromPhone(window.location.hash);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [session, viewMode, narrowViewport]);
  // T727: Back from a full page opened over the phone shell reopens the shell
  // on the screen it was opened from. The address alone cannot say so: the
  // shell shares the landing page's address, so the desktop page used to stay
  // up under it. Forward onto that page opens the page again.
  useEffect(() => {
    if (!session || session.platformAdmin || !inMobileContext) return;
    const onPop = (event: PopStateEvent) => {
      const state = event.state as { mobileView?: string; [PAGE_OVER_SHELL]?: boolean } | null;
      if (state?.[PAGE_OVER_SHELL]) setForceDesktop(true);
      if (!state?.mobileView || !forceDesktop) return;
      const restored = restoredShellView(state) as ShellView | null;
      // A screen with neither its own address nor a restorable state cannot come back.
      if (!restored && !parseRouteHash(window.location.hash)?.shellView) window.history.replaceState({ mobileView: "home" }, "");
      shellRestorePending.current = restored !== null && restored !== "home";
      setShellStart({ view: restored ?? "home" });
      setForceDesktop(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [session, inMobileContext, forceDesktop]);
  const pageRef = useRef(page);
  pageRef.current = page;
  // NAV-AUDIT (2026-12-01): the address bar is the source of truth for the
  // page. Back/Forward (popstate), pasted links and old label bookmarks all
  // resolve through parseRouteHash; a hash that is not a route (an in-page
  // anchor) is left alone instead of bouncing to the landing page.
  useEffect(() => {
    const applyHash = (event?: Event) => {
      const route = parseRouteHash(window.location.hash);
      if (!route) {
        // An in-page anchor that is on the page stays put; a mistyped or
        // stale address (no route, no such section) recovers to the
        // landing page instead of leaving the old page under a bad URL.
        // The visibility redirect below narrows Overview per role.
        const raw = decodeURIComponent(window.location.hash.slice(1));
        if (!event || !raw || isStandaloneHash(window.location.hash) || document.getElementById(raw)) return;
        setPendingRoute(null);
        setChartPersonId(null);
        setChartSection(null);
        setDetailSiteId(null);
        setPage("Overview");
        window.history.replaceState(null, "", routeHash({ page: "Overview" }));
        return;
      }
      // T744: the lists share one search field's text. Back, Forward and
      // links drop it on a page change, as navigate() does; it used to
      // filter the next list down to nothing.
      if (route.page !== pageRef.current) setQuery("");
      // T837: requirement details belong to the page they were opened on. Left
      // open under the phone's own screens, they came up on the next page.
      setSelectedId(null);
      if (route.page === "Individual chart" || route.page === "Site detail") {
        setPendingRoute(route);
        return;
      }
      setPendingRoute(null);
      setChartPersonId(null);
      setChartSection(null);
      setDetailSiteId(null);
      // Back from a sheet closes it; its own address opens it.
      setPacket(null);
      setPendingSheetId(route.packetId ?? null);
      if (route.shellView && !phoneLayoutRef.current) {
        settlePhoneAddress.current(route);
        return;
      }
      setPage(route.page);
      if (route.hubTab) setHubFocusTab(route.hubTab);
      if (route.page === "Messages") setMessageThreadId(route.threadId ?? null);
      if (route.page === "Extraction review") setExtractionUploadId(route.uploadId ?? null);
      if (route.page === "Controlled counts") setCountSiteId(route.siteId ?? null);
      if (route.page === "Event report") setEventReportId(route.reportId ?? null);
      setAssignmentsStaffId(route.staffId ?? null);
      // Old label bookmarks and notification paths settle on the page's slug.
      const canonical = routeHash(route);
      if (!route.anchor && window.location.hash !== canonical) {
        window.history.replaceState(null, "", canonical);
      }
      if (route.anchor) openAtSection(route.anchor);
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    window.addEventListener("popstate", applyHash);
    return () => {
      window.removeEventListener("hashchange", applyHash);
      window.removeEventListener("popstate", applyHash);
    };
  }, []);
  // A chart or site address resolves once the workspace has loaded the
  // person or site it names. An id this user cannot see lands on the list.
  useEffect(() => {
    if (!pendingRoute || !session || !workspace) return;
    setPendingRoute(null);
    // Same scope as the lists: only people and sites this user can see.
    const visibleSites = sitesVisibleTo(session, workspace.sites, workspace.staff, workspace.assignmentSiteIds);
    if (pendingRoute.page === "Individual chart") {
      const match = individualsInScope(workspace.individuals, visibleSites, workspace.assignedIndividualIds)
        .find((p) => p.id === pendingRoute.individualId) ??
        // T456: an archived (discharged) chart the viewer may read.
        workspace.dischargedIndividuals?.find((p) => p.id === pendingRoute.individualId);
      if (match && pageVisible(session, "Individual chart")) {
        setChartPersonId(match.id);
        setChartSection(pendingRoute.anchor ?? null);
        setChartMonth(undefined);
        setDetailSiteId(null);
        setPage("Individual chart");
      } else {
        const fallback = pageVisible(session, "Individuals") ? "Individuals" : defaultLandingPage(session);
        setAccessNotice(chartAccessNotice(session.roleKey, fallback, pageVisible(session, "Individual chart")));
        setPage(fallback);
        window.history.replaceState(null, "", routeHash({ page: fallback }));
      }
      return;
    }
    const siteMatch = visibleSites.find((row) => row.id === pendingRoute.siteId);
    setChartPersonId(null);
    setSiteStartTab(undefined);
    if (siteMatch) {
      setDetailSiteId(siteMatch.id);
      setPage("Site detail");
    } else {
      setAccessNotice(siteAccessNotice(session.roleKey, "Sites & programs"));
      setPage("Sites & programs");
      window.history.replaceState(null, "", routeHash({ page: "Sites & programs" }));
    }
  }, [pendingRoute, session, workspace]);
  // F-541-1: only a sheet already in this viewer's own list opens.
  useEffect(() => {
    if (!pendingSheetId || !session || !workspace) return;
    setPendingSheetId(null);
    const sheet = packetsVisibleTo(session, workspace.packets).find((row) => row.packet.id === pendingSheetId);
    if (sheet) {
      setPacket(sheet);
      return;
    }
    setAccessNotice(sheetAccessNotice());
    window.history.replaceState(null, "", routeHash({ page: "Acknowledgments" }));
  }, [pendingSheetId, session, workspace]);
  // T803: only someone in this viewer's own staff list opens.
  useEffect(() => {
    if (!assignmentsStaffId || !session || !workspace || page !== "Staff") return;
    const listed = everyStaff(workspace);
    if (staffVisibleTo(session, listed, workspace.assignmentSiteIds).some((row) => row.id === assignmentsStaffId)) return;
    setAssignmentsStaffId(null);
    setAccessNotice(staffAccessNotice());
    window.history.replaceState(window.history.state, "", routeHash({ page: "Staff" }));
  }, [assignmentsStaffId, session, workspace, page]);
  // KIOSK-TIME-CLOCK: keep the standalone kiosk screen in sync with the hash.
  useEffect(() => {
    const syncKioskHash = () => setKioskHash(window.location.hash);
    window.addEventListener("hashchange", syncKioskHash);
    return () => window.removeEventListener("hashchange", syncKioskHash);
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearchOpen(true);
        searchRef.current?.focus();
      }
      if (e.key === "Escape") {
        // If focus is inside a field, let the field keep its own behavior
        // instead of wiping the global search while the user is typing.
        if (
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement
        ) {
          return;
        }
        setGlobalQuery("");
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  // The search never follows the user (batch 13). T744: that includes its
  // text, which reopened the old results on the next focus, and a move that
  // keeps the page (one chart or home to another), which left them open.
  useEffect(() => {
    setSearchOpen(false);
    setGlobalQuery("");
  }, [page, chartPersonId, detailSiteId, eventReportId, messageThreadId, forceDesktop]);
  // KIOSK-TIME-CLOCK: punch-only standalone page — no session, no app
  // shell, no nav. Renders before every other gate so a kiosk never needs
  // a login. Leaving the hash unmounts the kiosk and restores the app.
  const kioskToken = kioskTokenFromHash(kioskHash);
  if (kioskToken !== null) {
    return <KioskClockPage token={kioskToken} />;
  }
  // T622: on a phone the header, with the bell and its last known count,
  // stays up while the workspace loads.
  const workspaceLoading =
    session &&
    phoneLayout &&
    !session.mustChangePassword &&
    session.agencyStatus === "active" ? (
      <MobileLoading agencyName={session.agencyName} unread={notifications.unread} unreadState={notifications.unreadState} />
    ) : (
      <BrandLoader status="Loading workspace…" />
    );
  if (loading) {
    if (loadStalled) {
      return (
        <WorkspaceStallCard
          onSignOut={() => void signOut()}
        />
      );
    }
    return workspaceLoading;
  }
  // PHASE 8: a family-access viewer gets the read-only family view and
  // nothing else — no staff shell, no navigation, no write controls.
  if (!session && viewer) {
    return <FamilyView home={viewer} onSignOut={() => void signOut()} />;
  }
  if (!session) {
    return <AuthEntry />;
  }
  if (session.mustChangePassword) {
    return <ChangePasswordScreen />;
  }
  if (!session.platformAdmin && session.agencyStatus !== "active") {
    return <PendingAgencyScreen />;
  }
  if (!workspace) {
    if (error) {
      return (
        <div className="login-shell">
          <div className="login-card">
            <div className="login-brand">
              <ComplyRerWordmark size={36} />
            </div>
            <h1>Could not open the workspace</h1>
            <p role="alert">{error}</p>
            <button className="button primary full" type="button" onClick={() => void refresh().catch(() => {})}>
              <RotateCcw size={16} /> Try again
            </button>
            <div className="login-demo">
              <button type="button" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </div>
      );
    }
    if (loadStalled) {
      return (
        <WorkspaceStallCard
          onSignOut={() => void signOut()}
        />
      );
    }
    return workspaceLoading;
  }
  if (
    needsLogoStep(session, workspace) &&
    logoStepDoneFor !== session.userId &&
    !logoStepSkipped(session.agencyId, session.userId)
  ) {
    return (
      <AgencyLogoStep
        onDone={() => {
          rememberLogoStepSkipped(session.agencyId, session.userId);
          setLogoStepDoneFor(session.userId);
        }}
      />
    );
  }
  const sites = sitesVisibleTo(session, workspace.sites, workspace.staff, workspace.assignmentSiteIds);
  const consentScore: ConsentScoreInput =
    consentRegisterState.kind === "ready"
      ? {
          kind: "ready",
          items: consentRequirementItems(
            consentRegisterState.register,
            new Map(sites.map((s) => [s.id, s.name] as const)),
          ),
        }
      : consentRegisterState.kind === "excluded"
        ? { kind: "excluded" }
        : {
            kind: "unknown",
            reason: consentRegisterState.kind === "error" ? "error" : "loading",
          };
  // T179: Individuals in scope are the PLACEMENTS at the visible sites
  // (siteId first, name only for rows without one) — the same rule every
  // site count reads, so a site card and the People list cannot disagree.
  // D68 retest: plus anyone a person-level assignment opens — their house
  // is deliberately not a visible site, so placement alone would drop them.
  const individuals = individualsInScope(workspace.individuals, sites, workspace.assignedIndividualIds);
  // The open chart's Individual, only if this viewer's own lists hold them.
  const chartPerson = individuals.find((p) => p.id === chartPersonId) ??
    workspace.dischargedIndividuals?.find((p) => p.id === chartPersonId);
  // Wave 6 item 4: the Staff directory follows the same site scoping as
  // every other staff list (staffVisibleTo) — a house manager sees the
  // staff of her homes, not the whole agency.
  const staff = staffVisibleTo(session, workspace.staff, workspace.assignmentSiteIds);
  // One visible-staff collection drives BOTH the header count and the table
  // rows, so the two can never disagree when a site or search filter is set.
  // T664: deactivated people are a separate list, shown only by the Account
  // status filter; the access panel finds either kind.
  const deactivatedStaff = staffVisibleTo(
    session,
    workspace.deactivatedStaff ?? [],
    workspace.assignmentSiteIds,
  );
  const staffInStatus = staffForFilter(staffStatusFilter, staff, deactivatedStaff);
  const assignmentsStaff = [...staff, ...deactivatedStaff].find((row) => row.id === assignmentsStaffId);
  const visibleStaff = staffInStatus.filter(
    (s) =>
      s.name.toLowerCase().includes(query.toLowerCase()) &&
      (site === "All sites" || s.site === site),
  );
  const data = {
    requirements: workspace.requirements,
    plans: workspace.plans,
    activity: workspace.activity,
  };
  // Same single-collection pattern as visibleStaff: the Individuals grid and
  // its empty state, and the Documents table and its empty state, each read
  // one filtered list so the zero case can never render as a blank area.
  const visibleIndividuals = individuals.filter(
    (p) =>
      (site === "All sites" || p.site === site) &&
      p.name.toLowerCase().includes(query.toLowerCase()),
  );
  const visiblePlans = data.plans.filter(
    (p) =>
      (site === "All sites" || p.site === site) &&
      (status === "All statuses" || p.status === status) &&
      documentMatches(p, query, centralTodayIso()),
  );
  const selected = selectedId
    ? (data.requirements.find((r) => r.id === selectedId) ?? null)
    : null;
  const canManage = can(session, "requirements.approve");
  const canUpload = can(session, "documents.upload");
  const canAddSite = can(session, "sites.create");
  // D62: Add an individual opens Intake — saving a draft or activating,
  // each its own grantable capability.
  const canAddPerson = can(session, "intake.activate") || can(session, "intake.save_draft");
  const canInvite = can(session, "members.invite");
  // LIFEPATH-P4 (certificates): who may open the staff certificates section.
  const canViewCerts =
    can(session, "hr.view_staff") || can(session, "certificates.manage");
  const canAssign = can(session, "members.assign_roles");
  // ISP workflow P1: per-person grants of the PCSP pipeline permissions.
  const canManagePipelineGrants = can(session, "roles.manage");
  // T454: the additive house / person assignment list (role default or a
  // per-person grant; the RPCs re-check).
  const canManageAssignments = can(session, "members.manage_assignments");
  // HR-ROLES (2026-09-13): the Roles & access page edits role templates —
  // HR can assign roles to people but cannot redefine the roles themselves.
  const canManageRoles = can(session, "roles.manage");
  const canCompleteWork = can(session, "requirements.complete");
  const canExportAudit = can(session, "audit.export");
  const canResetPassword = canResetStaffPassword(session.roleKey);
  // T495: clear a staff member's sign-in lockout (members.unlock_sign_in).
  const canUnlockSignInHere = canUnlockSignIn(session.permissions);
  // T664: turn a leaver's sign-in off or back on (members.deactivate).
  const canDeactivateHere = canDeactivateStaff(session.permissions);
  // Wave 7N (batches 76/78): the sample-workspace reset is destructive
  // and workspace-level — administrator + local/demo mode only; hosted
  // mode and every other role do not render it (or its Settings section).
  const canResetWorkspace = canResetSampleWorkspace(session, usingHostedBackend);
  const visibleSiteNames = new Set(sites.map((row) => row.name));
  // D68 retest: an assigned person's own requirements show without their house.
  const assignedIndividualIds = new Set(workspace.assignedIndividualIds ?? []);
  // DSP-ASSIGNED-SCOPE: a DSP's Requirements surface (list, category
  // pages, search, counts) holds only requirements they own — see
  // requirementsVisibleTo. Other roles keep the site-scoped list.
  // D68 retest: an Individual's requirement follows the Individual even
  // when their house is not in visibleSiteNames (person-only assignment).
  const visibleRequirements = requirementsVisibleTo(
    session,
    data.requirements.filter((r) =>
      visibleSiteNames.has(r.site) || (r.individualId != null && assignedIndividualIds.has(r.individualId))),
  );
  // T827: null for a role that does not open Individuals' records (HR).
  const openRequirementsOf = openRequirementCounts(session, visibleRequirements);
  // DSP-ASSIGNED-SCOPE: the Acknowledgments page and its nav badge
  // show a DSP only sheets carrying their own signature row.
  const visiblePackets = packetsVisibleTo(session, workspace.packets);
  const scoped = visibleRequirements.filter(
    (r) => site === "All sites" || r.site === site,
  );
  const searchHits = searchRequirements(scoped, globalQuery);
  // Directory hits (batch 13): people and homes, drawn only from
  // collections already scoped to the caller's readable sites —
  // `individuals` and `sites` are visibility-filtered above; staff are
  // limited to the visible sites plus agency-wide memberships (no site),
  // so search can never surface a record from a home the caller cannot
  // open.
  const visibleSiteIds = new Set(sites.map((row) => row.id));
  const directoryHits = searchDirectory(
    {
      individuals: individuals.map((p) => ({
        id: p.id,
        name: p.name,
        site: p.site,
      })),
      staff: staff
        .filter((s) => s.siteId === null || visibleSiteIds.has(s.siteId))
        .map((s) => ({ id: s.id, name: s.name, role: s.role, site: s.site })),
      sites: sites.map((s) => ({ id: s.id, name: s.name })),
    },
    globalQuery,
  ).map((hit) => {
    const person = hit.kind === "individual" && individuals.find((p) => p.id === hit.id);
    return person ? { ...hit, label: personLabel(person, individuals, ["site"]) } : hit;
  });
  const alertItems = scoped.filter((r) =>
    ["Overdue", "Expired", "Pending review"].includes(r.status),
  );
  const personalItems = personalQueue({
    session,
    items: visibleRequirements,
    packets: workspace.packets,
    planStacks: workspace.planStacks,
    canApprove: canManage,
    monthly: workspace.monthly,
    monthlyDue: workspace.monthlyDue,
    individuals,
    sites,
    siteReviews: workspace.siteReviews,
  });
  const m = metrics(scoped);
  const isCategory = categories.includes(page as (typeof categories)[number]);
  const auditMode = page === "Audit center";
  // Everything the list shows before the status tab: the tab counts
  // come from this, so each count matches what its tab opens.
  const statusPool = scoped.filter(
    (r) =>
      (!isCategory || r.category === page) &&
      (page !== "Review queue" || r.status === "Pending review") &&
      `${r.title} ${r.person} ${r.site} ${r.owner} ${r.source}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const filtered = statusPool.filter(
    (r) => status === "All statuses" || matchesStatusTab(r.status, status),
  );
  // T629/T630: what the list holds with every filter cleared, so an empty
  // list can say whether filters hide items or the scope truly has none.
  const requirementPagePool = visibleRequirements.filter(
    (r) =>
      (!isCategory || r.category === page) &&
      (page !== "Review queue" || r.status === "Pending review"),
  );
  // T657: hidden counts follow the signed-in person's homes, never the
  // screen size, so each count says which homes it covers.
  const scopeHomes = scopeHomesText(sites.length, isAgencyWideViewer(session));
  const requirementEmpty = requirementListEmpty({
    page,
    filters: [
      site !== "All sites" ? site : null,
      query.trim() ? `search \u201c${query.trim()}\u201d` : null,
      page !== "Review queue" && status !== "All statuses" ? status : null,
    ].filter((label): label is string => Boolean(label)),
    inScope: requirementPagePool.length,
    scope: scopeHomes,
  });
  const auditItems = scoped.filter(
    (r) =>
      (auditCategory === "All categories" || r.category === auditCategory) &&
      (auditPerson === "All individuals" || r.individualId === auditPerson) &&
      (auditOwner === "All staff" || r.ownerUserId === auditOwner) &&
      r.due >= auditFrom &&
      r.due <= auditTo,
  );
  // T630: the audit register says which filters emptied it and clears
  // them in one tap (dates widen to cover every requirement in scope).
  const auditEmpty = requirementListEmpty({
    page: "Audit center",
    filters: [
      site !== "All sites" ? site : null,
      ...individuals.filter((p) => p.id === auditPerson).map((p) => personLabel(p, individuals)),
      ...staff.filter((s) => s.id === auditOwner).map((s) => personLabel(s, staff)),
      auditCategory !== "All categories" ? auditCategory : null,
      auditFrom && auditTo ? `due ${formatDate(auditFrom)} to ${formatDate(auditTo)}` : null,
    ].filter((label): label is string => Boolean(label)),
    inScope: visibleRequirements.length,
    scope: scopeHomes,
  });
  function clearAuditFilters() {
    setSite("All sites");
    setAuditPerson("All individuals");
    setAuditOwner("All staff");
    setAuditCategory("All categories");
    const dues = visibleRequirements.map((r) => r.due).filter(Boolean).sort();
    if (dues.length > 0) {
      setAuditFrom(dues[0]);
      setAuditTo(dues[dues.length - 1]);
    }
  }
  function navigate(next: string, nextStatus = "All statuses") {
    if (!pageVisible(session!, next)) return;
    if (next !== page && asksFirst(() => navigate(next, nextStatus))) return;
    if (next !== "Individual chart") setChartPersonId(null);
    if (next !== "Individual chart") setChartSection(null);
    if (next !== "Site detail") setDetailSiteId(null);
    setSiteTask(null);
    if (next === "Messages") setMessageThreadId(null);
    // T671: on a phone #/scheduling is the shell's own screen (T653). The
    // menu used to open the desktop board under that same address, so a
    // reload swapped the screen and took the menu away with it.
    if (next === "Scheduling" && inMobileContext && !session!.platformAdmin) setForceDesktop(false);
    // Opening the page lands on the list, not on the review last opened.
    if (next === "Extraction review") setExtractionUploadId(null);
    if (next === "Controlled counts") setCountSiteId(null);
    setAssignmentsStaffId(null);
    setPage(next);
    setStatus(nextStatus);
    setQuery("");
    setDrawerOpen(false);
    setTaskPage(null);
    pushRoute(routeHash({ page: next }));
    startAtTop();
  }
  // NAV-AUDIT: each page change is a history entry, so the browser's Back
  // and Forward buttons move between pages instead of leaving the app.
  function pushRoute(hash: string) {
    const overShell = inMobileContext && restoredShellView(window.history.state) !== null;
    if (window.location.hash === hash) {
      // T727: the phone shell shares the landing page's address, so opening
      // that page over the shell is a new entry all the same. Without one,
      // Back skipped the screen it was opened from.
      if (overShell) window.history.pushState({ [PAGE_OVER_SHELL]: true }, "", hash);
      return;
    }
    // T171 tab leg: the hub keeps its tab in the address (#/hub/payroll).
    // Opening the hub while it is open is not a new page; its tab (and a
    // focus intent beside this call) settle the address in place.
    if (
      parseRouteHash(hash)?.page === "Employee Hub" &&
      parseRouteHash(window.location.hash)?.page === "Employee Hub"
    ) {
      return;
    }
    // T658: a shell screen with its own address (#/tasks) opens the landing
    // page under another one. It needs the same mark, or Forward would show
    // the shell's Home instead of the page.
    const landing = overShell && session && hash === routeHash({ page: defaultLandingPage(session) });
    window.history.pushState(landing ? { [PAGE_OVER_SHELL]: true } : null, "", hash);
  }
  // T591/T592: open one conversation on the Messages page, with its own
  // address. From another page this is a new history entry; inside
  // Messages, opening a thread is too (Back returns to the list), while
  // closing one after Hide or a failed open replaces the entry.
  function openMessageThread(threadId: string | null, options: { replace?: boolean } = {}) {
    if (!pageVisible(session!, "Messages")) return;
    if (page !== "Messages" && asksFirst(() => openMessageThread(threadId, options))) return;
    const hash = routeHash({ page: "Messages", threadId: threadId ?? undefined });
    if (page !== "Messages") {
      // One history entry for "went to this conversation": navigate()
      // pushes #/messages, which the thread address then replaces.
      navigate("Messages");
      setMessageThreadId(threadId);
      if (window.location.hash !== hash) window.history.replaceState(null, "", hash);
      return;
    }
    setMessageThreadId(threadId);
    if (window.location.hash === hash) return;
    if (options.replace) window.history.replaceState(null, "", hash);
    else window.history.pushState(null, "", hash);
  }
  // One home's controlled count, with its own address. Opening it is one
  // history entry; picking another home on the page replaces it.
  function openControlledCounts(siteId: string) {
    if (!pageVisible(session!, "Controlled counts")) return;
    if (page !== "Controlled counts" && asksFirst(() => openControlledCounts(siteId))) return;
    if (page !== "Controlled counts") navigate("Controlled counts");
    setCountSiteId(siteId);
    window.history.replaceState(window.history.state, "", routeHash({ page: "Controlled counts", siteId }));
  }
  // PCSP-DOCUMENTS-MOUNT (2026-11-12): upload completion hands off to the
  // extraction review page with the new upload selected — for roles that
  // also hold documents.review. Upload-only roles (house managers) stay on
  // the upload card's ready state with a toast; the review page is gated
  // on documents.review, so navigate() would refuse them anyway.
  // Intake Phase 2: after Add an individual, a finished AI extraction goes
  // straight to review (same hand-off as Document upload); otherwise the
  // chart opens, with the reason when extraction did not finish.
  function finishIntake(
    created: ChartPerson,
    siteName: string,
    followUp?: import("./features/AddIndividualForm").IntakeFollowUp,
  ) {
    const summary = followUp?.filedForExisting
      ? "PCSP filed on the Individual’s chart."
      : `Individual added to ${siteName}.`;
    if (followUp?.photoError) notify(`The photo was not saved: ${followUp.photoError} Add it from the chart.`);
    if (followUp?.uploadId && session && canReviewDocuments(session)) {
      notify(`${summary} Review the extracted requirements.`);
      handleDocumentUploaded(followUp.uploadId);
      return;
    }
    if (followUp?.uploadId) {
      openPersonChart(created);
      notify(`${summary} The extracted requirements are waiting for a program manager's review.`);
      return;
    }
    openPersonChart(created);
    notify(
      followUp?.aiSkippedNoText
        ? `${summary} The PCSP is on the chart but was not AI-processed. ${followUp.aiSkippedReason ?? "No text could be read from it."}`
        : followUp?.aiError
          ? `${summary} AI extraction did not finish: ${followUp.aiError}`
          : summary,
    );
  }

  // F-541-1: one review and one sheet each have an address, like a message
  // thread: opening is a new history entry (Back returns to the list),
  // closing settles the entry on the list.
  function openReview(uploadId: string | null) {
    setExtractionUploadId(uploadId);
    if (uploadId) {
      pushRoute(routeHash({ page: "Extraction review", uploadId }));
      startAtTop();
    } else window.history.replaceState(null, "", routeHash({ page: "Extraction review" }));
  }
  function openSheet(sheet: PacketDetail) {
    setPacket(sheet);
    pushRoute(routeHash({ page: "Acknowledgments", packetId: sheet.packet.id }));
  }
  function closeSheet() {
    setPacket(null);
    if (parseRouteHash(window.location.hash)?.packetId) {
      window.history.replaceState(null, "", routeHash({ page: "Acknowledgments" }));
    }
  }

  // T803: one staff member's assignments, addressed like a sheet above.
  function openAssignments(staffId: string) {
    setAssignmentsStaffId(staffId);
    pushRoute(routeHash({ page: "Staff", staffId }));
  }
  function closeAssignments() {
    setAssignmentsStaffId(null);
    if (parseRouteHash(window.location.hash)?.staffId) {
      window.history.replaceState(window.history.state, "", routeHash({ page: "Staff" }));
    }
  }

  function handleDocumentUploaded(uploadId: string) {
    if (session && canReviewDocuments(session)) {
      navigate("Extraction review");
      openReview(uploadId);
    } else {
      notify("Extraction is ready for review.");
    }
  }
  function chartIsOpen(individualId: string): boolean {
    return page === "Individual chart" && chartPersonId === individualId;
  }
  function openPersonChart({ individualId }: ChartPerson, sectionId?: string, standsAlone = false) {
    if (!chartIsOpen(individualId) && asksFirst(() => openPersonChart({ individualId }, sectionId, standsAlone))) return;
    // NAV-AUDIT: remember where the chart was opened from (a site's
    // Individuals tab, Appointments, the Overview…) so its Back button
    // returns there with the same site, not always to the Individuals list.
    // A chart bridged from the phone shell returns to Individuals: the
    // desktop page underneath was never on screen. So does one opened from
    // the bell (T663): a notice does not belong to the page under it.
    if (standsAlone) {
      setChartReturn(null);
    } else if (page !== "Individual chart") {
      setChartReturn({ page, siteId: page === "Site detail" ? detailSiteId : null });
    }
    setTaskPage(null);
    setChartPersonId(individualId);
    setChartSection(sectionId ?? null);
    setChartMonth(undefined);
    setPage("Individual chart");
    setQuery("");
    setDrawerOpen(false);
    pushRoute(routeHash({ page: "Individual chart", individualId }));
    if (!sectionId) startAtTop();
  }
  function closePersonChart() {
    const back = chartReturn;
    setChartReturn(null);
    if (back?.page === "Site detail" && back.siteId) {
      openSiteDetail(back.siteId, siteReturnPage);
      return;
    }
    navigate(back && pageVisible(session!, back.page) ? back.page : "Individuals");
  }
  // Create-flow completion (simulation batches 2/3): the global site filter
  // survives page changes, so a record created for a different house than
  // the filtered one stays hidden in its list until a full page reload —
  // the create looks like it failed. When a create lands, move the filter
  // to the record's house, but only in that case: an unfiltered view and a
  // same-house view are left exactly as the user set them.
  function revealCreatedSite(siteName: string) {
    const next = siteFilterForCreatedRecord(site, siteName);
    if (next !== site) setSite(next);
  }
  // T663: open one event report, from a notice or an Overview row.
  function openEventReport(reportId: string) {
    if (!pageVisible(session!, "Event report")) return;
    if (asksFirst(() => openEventReport(reportId))) return;
    setChartPersonId(null);
    setChartSection(null);
    setDetailSiteId(null);
    setEventReportId(reportId);
    setPage("Event report");
    setQuery("");
    setDrawerOpen(false);
    pushRoute(routeHash({ page: "Event report", reportId }));
    startAtTop();
  }
  function openSiteDetail(siteId: string, from: string | null = null, tab?: SiteDetailTabId) {
    if (asksFirst(() => openSiteDetail(siteId, from, tab))) return;
    setSiteStartTab(tab);
    setSiteReturnPage(from);
    setChartPersonId(null);
    setChartSection(null);
    setDetailSiteId(siteId);
    setPage("Site detail");
    setQuery("");
    setDrawerOpen(false);
    pushRoute(routeHash({ page: "Site detail", siteId }));
    startAtTop();
  }
  function selectRequirement(r: Requirement) {
    setSelectedId(r.id);
    setEvidence("");
    setFormError("");
  }
  /**
   * T837: opens one of the signed-in person's tasks where it is finished, and
   * returns the page that opened. Each place decides on its own who may act;
   * one this person cannot open falls back to the person's chart as before.
   */
  function openTask(item: PersonalWorkItem, overShell = false): string {
    const target = taskTarget(item);
    if (target.to === "requirement") {
      const row = visibleRequirements.find((entry) => entry.id === target.requirementId);
      if (row && (!overShell || pageVisible(session!, "Requirements"))) {
        // The phone has no page under the details, so its list comes with them.
        if (overShell) navigate("Requirements");
        selectRequirement(row);
        return overShell ? "Requirements" : page;
      }
    } else if (target.to === "sheet") {
      const sheet = packetsVisibleTo(session!, workspace!.packets).find((row) => row.packet.id === target.packetId);
      if (sheet && pageVisible(session!, "Acknowledgments")) {
        // One history entry for the sheet, like a message thread.
        navigate("Acknowledgments");
        setPacket(sheet);
        window.history.replaceState(
          window.history.state,
          "",
          routeHash({ page: "Acknowledgments", packetId: target.packetId }),
        );
        return "Acknowledgments";
      }
    } else if (target.to === "chart") {
      openPersonChart(target, target.section, overShell);
      setChartMonth(target.monthKey);
      return "Individual chart";
    } else if (target.to === "site") {
      setSite(target.siteName);
      navigate("Sites & programs");
      setSiteTask(target);
      return "Sites & programs";
    }
    if (item.individualId) {
      openPersonChart({ individualId: item.individualId }, undefined, overShell);
      return "Individual chart";
    }
    const landing = defaultLandingPage(session!);
    navigate(landing);
    return landing;
  }
  function notify(message: string) {
    showToast(message);
  }
  function openSettingsTarget(target: SettingsDiscoveryTarget) {
    if (target.kind === "hub-tab") {
      setHubFocusTab(target.tab);
      setHubFocusSubview(target.subview ?? null);
      navigate("Employee Hub");
    } else {
      navigate(target.page);
    }
  }
  function exportComplianceReport(items: Requirement[] = scoped) {
    if (!session || !workspace) return;
    const asOf = centralTodayIso();
    const card = metrics(items);
    const pdf = buildComplianceReportPdf({
      agencyName: session.agencyName,
      agencyIdentity: session.agencyIdentity,
      reportDate: new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      }),
      asOfDate: asOf,
      siteFilter: site,
      score: card.score,
      total: card.total,
      done: card.done,
      overdue: card.overdue,
      dueSoon: card.dueSoon,
      review: card.review,
      requirements: items,
      demoMode,
      logoDataUrl: workspace.branding.logoUrl,
    });
    downloadBlob(
      complianceReportPdfName(session.agencyName, asOf),
      pdf.output("blob"),
    );
    notify("Your compliance report PDF has been downloaded.");
  }
  async function finishRequirement() {
    if (!selected) return;
    try {
      await api.completeRequirement(selected.id, evidence);
      await refresh();
      setEvidence("");
      notify("Completion saved. Your compliance overview is up to date.");
    } catch (e) {
      setFormError((e as Error).message);
    }
  }
  async function approve() {
    if (!selected) return;
    try {
      await api.approveRequirement(selected.id);
      await refresh();
      setSelectedId(null);
      notify(
        "Requirement approved and activated. Earlier plan versions are retained.",
      );
    } catch (e) {
      setFormError((e as Error).message);
    }
  }
  function openEdit() {
    if (!selected) return;
    setFormError("");
    setEditDraft({
      title: selected.title,
      ownerUserId: staff.find((s) => s.id === selected.ownerUserId)?.id ?? "",
      due: selected.due.slice(0, 10),
      frequency: selected.frequency,
    });
  }
  async function saveEdit() {
    if (!selected || !editDraft) return;
    const title = editDraft.title.trim();
    if (!title) {
      setFormError("Enter a title for the requirement.");
      return;
    }
    try {
      await api.updateRequirement(selected.id, {
        title,
        dueOn: editDraft.due,
        frequency: editDraft.frequency,
        ownerUserId: editDraft.ownerUserId || undefined,
      });
      await refresh();
      setEditDraft(null);
      setFormError("");
      notify("Correction saved to the audit trail.");
    } catch (e) {
      setFormError((e as Error).message);
    }
  }
  function askCopilot(question: string, chosenId?: string) {
    setCopilotQuestion(question);
    const q = question.toLowerCase();
    let result = scoped.filter(
      (r) => r.status !== "Compliant" && r.status !== "Pending review",
    );
    const matchingSite = sites.find(
      (s) =>
        q.includes(s.name.toLowerCase()) || q.includes(s.address.split(" ")[0]),
    );
    const named = chosenId
      ? individuals.filter((p) => p.id === chosenId)
      : peopleInQuestion(question, individuals, site);
    if (named.length > 1) {
      setAnswer({
        text: `${named.length} Individuals match. Choose one.`,
        items: [],
        people: named.map((p) => ({ id: p.id, label: personLabel(p, individuals), question })),
      });
      return;
    }
    const matchingPerson = named.at(0);
    if (matchingPerson)
      result = scoped.filter((r) => r.individualId === matchingPerson.id);
    const about = chosenId && matchingPerson ? `${personLabel(matchingPerson, individuals)}: ` : "";
    if (matchingSite)
      result = result.filter((r) => r.site === matchingSite.name);
    if (/delegat|expir/.test(q))
      result = result.filter((r) => r.category === "Nursing delegations");
    if (/equipment/.test(q))
      result = result.filter((r) => r.category === "Equipment checks");
    if (/acknowledg|sign|pcsp/.test(q))
      result = result.filter((r) => r.category === "PCSP acknowledgments");
    if (/overdue|urgent/.test(q))
      result = result.filter((r) => ["Overdue", "Expired"].includes(r.status));
    const understood =
      matchingPerson ||
      matchingSite ||
      /audit|risk|prioriti|missing|overdue|delegat|expir|equipment|acknowledg|sign|pcsp|attention/.test(
        q,
      );
    const overdueCount = result.filter((r) =>
      ["Overdue", "Expired"].includes(r.status),
    ).length;
    setAnswer(
      understood
        ? {
            text: about + (result.length
              ? `I found ${result.length} matching ${result.length === 1 ? "requirement" : "requirements"} in ${copilotScopeLabel(demoMode, site)}. ${overdueCount} ${overdueCount === 1 ? "is" : "are"} overdue or expired. Open a source below to see the responsible person and next action.`
              : copilotEmptyText(demoMode)),
            items: result.slice(0, 8),
          }
        : {
            text: copilotFallbackText(demoMode),
            items: [],
          },
    );
  }
  const agencyNavItems = [
    {
      title: "Programs",
      items: [
        ["Overview", LayoutDashboard],
        // Role dashboards (2026-12-07): a separate page beside the Overview.
        ["Dashboard", ChartColumn],
        ["Scheduling", CalendarClock],
        ["Individuals", Users],
        ["Appointments", CalendarDays],
        ["Consents", FileText],
        ["Sites & programs", Building2],
        ["Intake", UserPlus],
        ["Staff", Users],
        ["Roles & access", KeyRound],
      ],
    },
    {
      title: "Compliance",
      items: [
        ["Requirements", ListChecks],
        ["Documents", FolderOpen],
        // PCSP-DOCUMENTS-MOUNT (2026-11-12): AI document ingestion —
        // pageVisible gates on documents.upload / documents.review.
        ["Document upload", FileUp],
        ["Review queue", ClipboardCheck],
        ["Extraction review", FileSearch],
        ["Audit center", ShieldCheck],
        ["Audit Me", ClipboardCheck],
        // QA-AUDIT-NAV (2026-09-14): quarterly site QA audits with
        // system-verified items, auditor scoring, and photo disputes.
        ["QA Review", BadgeCheck],
        ["Report Library", LibraryBig],
        ["Acknowledgments", PenLine],
        ["Activity log", History],
        ["AI settings", ServerCog],
      ],
    },
    {
      // Section header shows the current agency's display name — never a hardcoded name.
      title: session.agencyName,
      items: [
        // LIFEPATH-P2-NAV (training engine)
        ["Training", BookOpen],
        // LIFEPATH-P3-NAV (delegation forms)
        ["Delegations", FileText],
        // LIFEPATH-P4-NAV (certificates)
        ["Certificates", Award],
        // LIFEPATH-P5-NAV (HM weekly checklist)
        ["Weekly checklist", ClipboardCheck],
        ["Checklist assignments", ClipboardList],
        // LIFEPATH-P6-NAV (med supply forecast)
        ["Supply forecast", MedInventoryNavIcon],
        ["Controlled counts", ControlledCountNavIcon],
        // Medication orders worklist + expiring review report
        ["Medication orders", MedOrdersNavIcon],
        // LIFEPATH-P7-NAV (mileage tracking)
        ["Mileage", MileageNavIcon],
      ],
    },
    {
      title: "Employee hub",
      items: [
        ["Employee Hub", Briefcase],
        ["Messages", MessageSquare],
        ["Recognition", Trophy],
      ],
    },
  ] as const;
  const operatorIcons: Record<string, typeof ShieldCheck> = {
    Platform: ShieldCheck, Agencies: Building2, "AI settings": ServerCog,
    Staff: Users, "Roles & access": KeyRound, "Activity log": History,
  };
  const navItems: ReadonlyArray<{
    title: string;
    items: ReadonlyArray<readonly [string, typeof ShieldCheck | typeof MedInventoryNavIcon]>;
  }> = session.platformAdmin
    ? OPERATOR_NAV.map((group) => ({
        title: group.title,
        items: group.pages.map((name) => [name, operatorIcons[name]] as const),
      }))
    : agencyNavItems;
  if (mobileActive) {
    return (
      <>
        <ConfirmDialogHost />
        <ToastHost />
        <MobileShell
          api={api}
          session={session}
          workspace={workspace}
          queueItems={personalItems}
          priorities={alertItems}
          notifications={notifications}
          messageUnread={messageUnread}
          onSignOut={leaveAndSignOut}
          onDesktopView={leaving(({ view, siteId }) => {
            // Batch 28: preserve the current screen + house scope —
            // land on the desktop page for the same work in the same
            // house, not whatever page the desktop hash last held.
            const target = desktopTargetFor({
              view,
              siteId,
              canPage: (page) => pageVisible(session, page),
            });
            pickViewMode("desktop");
            if (target.page === "Messages" && page === "Messages") {
              // T618: the inbox already owns the address (#/messages[/<id>]);
              // the desktop page opens on the same conversation.
              return;
            }
            if (target.page === "Site detail" && target.siteId) {
              openSiteDetail(target.siteId);
            } else {
              // NAV-AUDIT: the no-house fallback is Overview, which a DSP
              // cannot open — navigate() would refuse and leave a stale page.
              navigate(
                pageVisible(session, target.page)
                  ? target.page
                  : defaultLandingPage(session),
              );
            }
          })}
          startView={shellStart.view}
          // T592/T618: the phone inbox reads and writes the same route state
          // as the desktop Messages page (#/messages/<id>).
          messagesRouted={page === "Messages"}
          messageThreadId={messageThreadId}
          homeHash={routeHash({ page: defaultLandingPage(session) })}
          onMessagesRoute={(threadId) => {
            if (threadId === undefined) {
              // The shell's address no longer names this page (T658).
              setPage(defaultLandingPage(session));
              setMessageThreadId(null);
              return;
            }
            if (!pageVisible(session, "Messages")) return;
            setPage("Messages");
            setMessageThreadId(threadId);
          }}
          scheduleRouted={page === "Scheduling"}
          onScheduleRoute={(open) => setPage(open ? "Scheduling" : defaultLandingPage(session))}
          nav={{
            openPage: leaving((next) => {
              setForceDesktop(true);
              navigate(next);
            }),
            openTask: leaving((item, fromTasks) => {
              setForceDesktop(true);
              const opened = openTask(item, true);
              if (fromTasks) setTaskPage(opened);
            }),
            openMyCompliance: leaving(() => {
              setForceDesktop(true);
              openMyCompliance();
            }),
            openHubTab: leaving((tab) => {
              setForceDesktop(true);
              setHubFocusTab(tab);
              navigate("Employee Hub");
            }),
            openPersonChart: leaving((person, sectionId) => {
              setForceDesktop(true);
              openPersonChart(person, sectionId, true);
            }),
            openSite: leaving((siteId) => {
              setForceDesktop(true);
              openSiteDetail(siteId);
            }),
            openControlledCounts: leaving((siteId) => {
              setForceDesktop(true);
              openControlledCounts(siteId);
            }),
            openEventReport: leaving((reportId) => {
              setForceDesktop(true);
              openEventReport(reportId);
            }),
            // Open priorities on the phone Home: the row opens the same
            // requirement drawer the desktop bell dialog's row opens.
            openRequirement: leaving((requirementId) => {
              const row = data.requirements.find((r) => r.id === requirementId);
              if (!row) return;
              setForceDesktop(true);
              selectRequirement(row);
              if (pageVisible(session, "Requirements")) navigate("Requirements");
            }),
          }}
        />
      </>
    );
  }
  return (
    <>
    <ConfirmDialogHost />
    <ToastHost />
    <div className={`app-shell${inMobileContext ? " mobile-context" : ""}`}>
      <NavDrawer>
        <button
          className="sidebar-close icon-button"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        >
          <X size={20} />
        </button>
        <button
          className="brand"
          onClick={() => navigate(session.platformAdmin ? "Platform" : "Overview")}
          aria-label="Complyrer home"
        >
          {/* At the scale of the 48px nav rows below it (chrome rollout,
              2026-12-09) — chrome.css section 9. */}
          <ComplyRerWordmark size={28} />
        </button>
        <button className="agency-picker" onClick={() => setModal("agency")}>
          <AgencyMark name={session.agencyName} logoUrl={workspace.branding.logoUrl} />
          <span>
            <strong>{session.agencyName}</strong>
            <small>{usingHostedBackend ? "Hosted workspace" : "Local workspace"}</small>
          </span>
          <ChevronDown size={15} />
        </button>
        <nav>
          {navItems.map((group) => {
            const items = group.items.filter(([name]) =>
              pageVisible(session, name),
            );
            if (!items.length) return null;
            return (
            <div className="nav-group" key={group.title}>
              <div className="nav-label">{group.title}</div>
              {items.map(([name, Icon]) => (
                <button
                  key={name}
                  onClick={() => {
                    navigate(name);
                  }}
                  aria-current={page === name ? "page" : undefined}
                  className={`nav-item ${page === name || (name === "Requirements" && isCategory) ? "active" : ""}`}
                >
                  <Icon size={18} />
                  <span>{name}</span>
                  {name === "Review queue" &&
                    metrics(visibleRequirements).review > 0 && (
                      // T629: the badge counts the same scope the queue
                      // lists (the viewer's visible requirements), never
                      // the whole agency's.
                      <span className="nav-count">
                        {metrics(visibleRequirements).review}
                      </span>
                    )}
                  {name === "Messages" && messageUnread > 0 && (
                    <span className="nav-count nav-count-unread">
                      {unreadBadgeText(messageUnread)}
                      <span className="sr-only"> unread</span>
                    </span>
                  )}
                  {name === "Acknowledgments" &&
                    visiblePackets.some((p) =>
                      p.rows.some((row) => !row.signedAt && p.packet.status === "open"),
                    ) && (
                      <span className="nav-count">
                        {
                          visiblePackets.filter((p) =>
                            p.rows.some((row) => !row.signedAt),
                          ).length
                        }
                      </span>
                    )}
                </button>
              ))}
            </div>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          {!session.platformAdmin && (
          <button
            className="assistant-card"
            onClick={() => setModal("copilot")}
          >
            <span className="assistant-card-top">
              <Sparkles size={18} />
              <span>Records</span>
            </span>
            <b>
              Ask Complyrer <ArrowUpRight size={15} />
            </b>
          </button>
          )}
          <button
            className="nav-item"
            onClick={openMobileView}
          >
            <Smartphone size={18} />
            <span>Mobile view</span>
          </button>
          <button
            className={`nav-item ${page === "Settings" ? "active" : ""}`}
            onClick={() => navigate("Settings")}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>
          <button
            className={`nav-item ${page === "Help" ? "active" : ""}`}
            onClick={() => navigate("Help")}
            aria-current={page === "Help" ? "page" : undefined}
          >
            <HelpCircle size={18} />
            <span>Help & resources</span>
          </button>
          <button
            className="profile"
            aria-label="Your profile"
            onClick={() => setModal("profile")}
          >
            <Avatar name={session.fullName} color="peach" />
            <span>
              <strong>{plainText(session.fullName)}</strong>
              <small>{session.platformAdmin ? "Platform operator" : roleLabel(session.roleKey, session.jobTitle)}</small>
            </span>
            <ChevronDown size={14} />
          </button>
        </div>
      </NavDrawer>
      <div className="main-shell page-shell">
        {/* A page opened from the phone shell carries one bar, not three:
            the way back to the shell sits in the top bar, and the demo
            banner (which the shell itself never shows) stays out. */}
        {demoMode && !returnToShell && (
          <DemoBanner
            onRestartTour={() => setTourOpen(true)}
            onSignOut={leaveAndSignOut}
          />
        )}
        <header className="topbar">
          <div className="breadcrumb">
            {returnToShell && (
              <ShellReturnButton onReturn={returnToPhoneHome} />
            )}
            <DrawerMenuButton />
            {/* NAV-AUDIT: the trail names the page's real sidebar section and
                links back up through drill-downs (chart → site → sites). */}
            {breadcrumbTrail({
              page,
              groupOf: (name) =>
                navItems.find((group) => group.items.some(([item]) => item === name))?.title ?? null,
              isCategory,
              personName: chartPerson?.name ?? null,
              chartFrom: chartReturn,
              siteName: (id) => sites.find((row) => row.id === id)?.name ?? null,
              detailSiteId,
            }).map((crumb, index, trail) =>
              index === trail.length - 1 ? (
                <strong key={crumb.label} aria-current="page">{crumb.label}</strong>
              ) : (
                <Fragment key={crumb.label}>
                  {crumb.page ? (
                    <button
                      type="button"
                      className="breadcrumb-link"
                      onClick={() =>
                        crumb.page === "Site detail" && crumb.siteId
                          ? openSiteDetail(crumb.siteId)
                          : navigate(crumb.page!)
                      }
                    >
                      {crumb.label}
                    </button>
                  ) : (
                    <span>{crumb.label}</span>
                  )}
                  <ChevronRight size={13} />
                </Fragment>
              ),
            )}
          </div>
          <div className="topbar-actions">
            <GlobalSearch
              mobileView={inMobileContext}
              inputRef={searchRef}
              query={globalQuery}
              onQueryChange={setGlobalQuery}
              open={searchOpen}
              onOpenChange={setSearchOpen}
              directoryHits={directoryHits}
              requirementHits={searchHits}
              onSelectIndividual={(h) => {
                setSearchOpen(false);
                setGlobalQuery("");
                openPersonChart({ individualId: h.id });
              }}
              onSelectStaff={(h) => {
                setSearchOpen(false);
                setGlobalQuery("");
                leavePage(() => {
                  navigate("Staff");
                  setQuery(h.name);
                });
              }}
              onSelectSite={(h) => {
                setSearchOpen(false);
                setGlobalQuery("");
                openSiteDetail(h.id);
              }}
              onSelectRequirement={(r) => {
                selectRequirement(r);
                setGlobalQuery("");
                setSearchOpen(false);
              }}
            />
            <span className="topbar-divider" />
            <NotificationBell unread={notifications.unread} unreadState={notifications.unreadState} onOpen={() => {
              setModal("notifications");
              void notifications.refresh();
            }} />
            <Avatar name={session.fullName} color="peach" small />
          </div>
        </header>
        <main>
          {accessNotice && accessNotice.page === page && (
            <section className="access-notice" role="alert" aria-labelledby="access-notice-title">
              <div>
                <h2 id="access-notice-title">
                  <ShieldAlert size={18} aria-hidden="true" /> {accessNotice.title}
                </h2>
                <p>{accessNotice.message}</p>
              </div>
              <button type="button" className="button" onClick={() => setAccessNotice(null)}>
                Got it
              </button>
            </section>
          )}
          <Suspense fallback={<BrandLoader variant="compact" status="Loading workspace page…" />}>
          {page === "Overview" ? (
            <Dashboard
              items={scoped}
              allItems={visibleRequirements}
              consentScore={consentScore}
              scorecard={workspace.scorecard}
              activity={data.activity}
              sites={sites}
              siteReviews={workspace.siteReviews}
              individuals={individuals}
              site={site}
              personalItems={personalItems}
              onOpenTask={openTask}
              snapshotLabel={overviewSnapshotLabel(session)}
              // A house manager runs one home: their Overview opens already
              // focused on it (their visible sites are just that home), and
              // the coverage board does not render here — it belongs inside
              // the home's own page. Agency-wide roles keep the board.
              showCoverageBoard={session.roleKey !== "house_manager"}
              onOpenMyCompliance={openMyCompliance}
              onOpenTeamSchedule={() => {
                setHubFocusTab("team-schedule");
                navigate("Employee Hub");
              }}
              onSite={setSite}
              onNavigate={navigate}
              onRequirement={selectRequirement}
              onOpenPerson={openPersonChart}
              onOpenEventReport={openEventReport}
              onOpenHouse={(siteId) => openSiteDetail(siteId, "Overview")}
              onCopilot={() => setModal("copilot")}
              onActivity={
                pageVisible(session, "Activity log")
                  ? () => navigate("Activity log")
                  : undefined
              }
            />
          ) : (
            <>
              {(page === "Requirements" ||
                page === "Review queue" ||
                isCategory) && (
                <>
                  <PageHeading
                    title={page === "Review queue" ? "Review queue" : page}
                  >
                    {canManage && (
                      <button
                        className="button primary"
                        onClick={() => setModal("new")}
                      >
                        <Plus size={16} /> Add requirement
                      </button>
                    )}
                  </PageHeading>
                  {page === "Requirements" && (
                    // T172: this register is requirements on Individuals'
                    // records and sites — not the viewer's own readiness.
                    // Say which population it holds and where the other
                    // lives, so "All requirements 0" never reads as a
                    // verdict on the viewer's own (assigned) requirements.
                    <p className="stack-help requirements-scope-note">
                      {session.roleKey === "dsp"
                        ? "Requirements on Individuals' records that are assigned to you."
                        : "Requirements on Individuals' records and program sites in your scope."}{" "}
                      Your own readiness requirements (certifications, trainings,
                      New Hire Binder) are counted in{" "}
                      <button type="button" className="text-button" onClick={openMyCompliance}>
                        My Compliance
                      </button>
                      .
                    </p>
                  )}
                  {/* One status control: the tabs. They cover every status
                      (Overdue includes Expired) and show their counts, so the
                      separate status dropdown is gone. The Review queue holds
                      only Pending review items, so it has no status tabs. */}
                  <div className="tabs" role="group" aria-label="Filter requirements">
                    <button
                      className={status === "All statuses" ? "selected" : ""}
                      aria-pressed={status === "All statuses"}
                      onClick={() => setStatus("All statuses")}
                    >
                      {page === "Review queue" ? "Waiting for review" : "All requirements"}{" "}
                      <span>{statusPool.length}</span>
                    </button>
                    {page !== "Review queue" &&
                      REQUIREMENT_STATUS_TABS.map((s) => {
                        const count = statusPool.filter((r) =>
                          matchesStatusTab(r.status, s),
                        ).length;
                        if (count === 0 && status !== s) return null;
                        return (
                          <button
                            key={s}
                            className={status === s ? "selected" : ""}
                            aria-pressed={status === s}
                            onClick={() => setStatus(s)}
                          >
                            {s} <span>{count}</span>
                          </button>
                        );
                      })}
                    <div className="tabs-right">
                      <select
                        aria-label="Requirement site"
                        value={site}
                        onChange={(e) => setSite(e.target.value)}
                      >
                        <option>All sites</option>
                        {sites.map((s) => (
                          <option key={s.name}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <section className="panel">
                    <FilterBar
                      query={query}
                      setQuery={setQuery}
                      count={filtered.length}
                    />
                    <RequirementTable
                      items={filtered}
                      onSelect={selectRequirement}
                      empty={
                        <Empty
                          title={requirementEmpty.title}
                          text={requirementEmpty.text}
                          mark={requirementEmpty.mark}
                          actions={
                            requirementEmpty.filtered ? (
                              <button
                                type="button"
                                className="button"
                                onClick={() => {
                                  setQuery("");
                                  setSite("All sites");
                                  setStatus("All statuses");
                                }}
                              >
                                Clear filters
                              </button>
                            ) : undefined
                          }
                        />
                      }
                    />
                  </section>
                </>
              )}
              {page === "Individuals" && (
                <>
                  <PageHeading title="Individuals">
                    {canAddPerson && (
                      <button
                        className="button primary"
                        onClick={() => setModal("add-person")}
                      >
                        <UserPlus size={16} /> Add an individual
                      </button>
                    )}
                    {canUpload && (
                      <button
                        className="button"
                        onClick={() => setModal("upload")}
                      >
                        <Upload size={16} /> Add a plan
                      </button>
                    )}
                  </PageHeading>
                  <div className="list-controls">
                    <div className="input-search">
                      <Search size={17} />
                      <input
                        aria-label="Search individuals"
                        placeholder="Find an individual…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </div>
                    <select
                      aria-label="Individuals site"
                      value={site}
                      onChange={(e) => setSite(e.target.value)}
                    >
                      <option>All sites</option>
                      {sites.map((s) => (
                        <option key={s.name}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  {visibleIndividuals.length === 0 ? (
                    <Empty
                      title="No individuals match your search"
                      text="Try a different name, or clear the search and site filter to see everyone."
                      mark="quiet"
                      actions={
                        <button
                          type="button"
                          className="button"
                          onClick={() => {
                            setQuery("");
                            setSite("All sites");
                          }}
                        >
                          Clear filters
                        </button>
                      }
                    />
                  ) : (
                  <div className="people-grid">
                    {visibleIndividuals
                      .map((p) => {
                        // D63 (founder decision 2026-12-17, closes T18):
                        // ONE readiness score per Individual — the fixed
                        // required set, "x of y" with the missing items
                        // named. Same computation as the chart and the
                        // dashboard (useIndividualReadiness). The register
                        // tasks below are counted, never a second percent.
                        const readiness = readinessOf(p.id);
                        const registerOverdue = metrics(
                          data.requirements.filter((r) => r.individualId === p.id),
                        ).overdue;
                        const renewals =
                          session && canSeeRenewals(session.roleKey)
                            ? (
                                workspace.planStacks.find((stack) => stack.individualId === p.id)
                                  ?.renewals ?? []
                              ).filter((row) => row.status !== "current")
                            : [];
                        return (
                          <button
                            className="panel person-card"
                            key={p.id}
                            onClick={() => openPersonChart({ individualId: p.id })}
                          >
                            <div className="person-card-top">
                              <Avatar name={p.name} color={p.color} src={p.photoUrl} />
                              <ArrowUpRight size={18} />
                            </div>
                            <h2>{p.name}</h2>
                            <p>
                              <Building2 size={14} />
                              {p.site}
                            </p>
                            {renewals.length > 0 && (
                              // Page audit 2026-12-01: these were 58px date
                              // discs that never said "overdue"; a labelled
                              // row reads faster and keeps the card short.
                              <ul className="person-renewals is-compact">
                                {renewals.slice(0, 3).map((row) => (
                                  <li key={row.id}>
                                    <span>{row.title}</span>
                                    <span className={`person-renewal-when ${row.status}`}>
                                      {renewalBadge(row.status)} · {formatDate(row.nextDueOn)}
                                    </span>
                                  </li>
                                ))}
                                {renewals.length > 3 && (
                                  <li className="person-renewals-more">
                                    +{renewals.length - 3} more renewal{renewals.length - 3 === 1 ? "" : "s"}
                                  </li>
                                )}
                              </ul>
                            )}
                            {session && canViewIndividualReadiness(session.roleKey) && (
                              <IndividualReadinessCompact readiness={readiness} />
                            )}
                            {registerOverdue > 0 && (
                              <p className="stack-help overdue-text">
                                {registerOverdue} register task{registerOverdue === 1 ? "" : "s"} overdue
                              </p>
                            )}
                          </button>
                        );
                      })}
                  </div>
                  )}
                  {/* T456: discharged people, read-only charts. */}
                  <DischargedList
                    people={workspace.dischargedIndividuals ?? []}
                    query={query}
                    onOpen={openPersonChart}
                  />
                </>
              )}
              {page === "Intake" && (
                <>
                  <PageHeading
                    title="Intake"
                    description="Intake creates an Individual and places them on a program site. Save a draft when details are still missing."
                  />
                  {/* D62: Intake drafts list + the intake form. */}
                  <IntakeWorkspace
                    onCreated={(created, _uploaded, siteName, followUp) => {
                      revealCreatedSite(siteName);
                      finishIntake(created, siteName, followUp);
                    }}
                  />
                </>
              )}
              {page === "Consents" && <ConsentsWorkspace />}
              {page === "Appointments" && (
                <AppointmentsPage onOpenPerson={openPersonChart} />
              )}
              {page === "Individual chart" && chartPersonId && (
                // Keyed by the person: a search or a link can go straight from one
                // chart to another, and a family link or half-filled form left
                // open must not follow onto the next person's chart.
                <IndividualChart
                  key={chartPersonId}
                  individualId={chartPerson?.id ?? ""}
                  initialSection={chartSection}
                  initialMonth={chartMonth}
                  onBack={closePersonChart}
                  backLabel={chartBackLabel(chartReturn, sites)}
                  onOpenMessageThread={(threadId) => openMessageThread(threadId)}
                  onOpenExtraction={handleDocumentUploaded}
                />
              )}
              {page === "Dashboard" && (
                <RoleDashboardPage
                  sites={sites}
                  requirements={visibleRequirements}
                  consentScore={consentScore}
                  onNavigate={(next, nextStatus) => navigate(next, nextStatus)}
                  onOpenHouse={(siteId) => openSiteDetail(siteId, "Dashboard")}
                  onOpenControlledCounts={openControlledCounts}
                  onOpenPerson={openPersonChart}
                  onOpenRequirement={(id) => {
                    const row = visibleRequirements.find((r) => r.id === id);
                    if (row) selectRequirement(row);
                    else navigate("Requirements");
                  }}
                  onOpenStaff={(name) => {
                    // The Staff list, narrowed to this person: their
                    // readiness, open requirements and certificates.
                    navigate("Staff");
                    setQuery(name);
                  }}
                />
              )}
              {page === "Event report" && eventReportId && (
                <EventReportPage
                  reportId={eventReportId}
                  homes={sites}
                  onHome={setDetailSiteId}
                  onBack={() => navigate(defaultLandingPage(session))}
                  onSeeAll={(siteId) => openSiteDetail(siteId, null, "reporting")}
                />
              )}
              {page === "Site detail" && detailSiteId && (
                <SiteDetailPage
                  siteId={detailSiteId}
                  initialTab={siteStartTab}
                  backLabel={siteReturnPage ? `Back to ${siteReturnPage}` : undefined}
                  onBack={() =>
                    navigate(
                      siteReturnPage && pageVisible(session, siteReturnPage)
                        ? siteReturnPage
                        : "Sites & programs",
                    )
                  }
                  onOpenIndividual={openPersonChart}
                  onOpenPage={(next) => navigate(next)}
                  onOpenControlledCounts={openControlledCounts}
                  onOpenReports={(siteId) => {
                    rememberPrint(session, { siteId }, workspace?.individuals ?? []);
                    navigate("Report Library");
                  }}
                />
              )}
              {page === "Sites & programs" && (
                <>
                  <SitesList
                    session={session}
                    sites={sites}
                    individuals={individuals}
                    requirements={data.requirements}
                    consentScore={consentScore}
                    siteReviews={workspace.siteReviews}
                    siteFilter={site}
                    onSiteFilter={setSite}
                    onOpenSite={openSiteDetail}
                    onAddSite={() => setModal("add-site")}
                    onAddPerson={(siteId) => {
                      setAddPersonSiteId(siteId);
                      setModal("add-person");
                    }}
                    canAddSite={canAddSite}
                    canAddPerson={canAddPerson}
                  />
                  {site !== "All sites" &&
                    sites
                      .filter((row) => row.name === site)
                      .map((row) => (
                        <div key={row.id}>
                          <SiteReviewPanel siteId={row.id} />
                          <SiteMonthlyChecks
                            key={siteTask?.monthKey}
                            siteId={row.id}
                            startMonth={siteTask?.siteName === row.name ? siteTask.monthKey : undefined}
                          />
                        </div>
                      ))}
                </>
              )}
              {page === "Staff" && (
                <>
                  <PageHeading title="Staff">
                    {canInvite && (
                      <button
                        className="button primary"
                        onClick={() => setModal("invite")}
                      >
                        <UserPlus size={16} /> Add member
                      </button>
                    )}
                  </PageHeading>
                  <section className="panel">
                    <div className="filter-bar">
                      <div className="input-search">
                        <Search size={17} />
                        <input
                          placeholder="Search staff…"
                          aria-label="Search staff"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </div>
                      <div className="staff-status-filter">
                        {/* T717: read-only for everyone who can open this
                            page; changing an account is members.deactivate. */}
                        <label>
                          Account status
                          <select
                            value={staffStatusFilter}
                            onChange={(e) => setStaffStatusFilter(e.target.value as StaffStatusFilter)}
                          >
                            <option value="current">Current staff ({staff.length})</option>
                            <option value="deactivated">Deactivated ({deactivatedStaff.length})</option>
                            <option value="all">Everyone ({staff.length + deactivatedStaff.length})</option>
                          </select>
                        </label>
                        <span className="muted">
                          {visibleStaff.length} {visibleStaff.length === 1 ? "team member" : "team members"}
                        </span>
                      </div>
                    </div>
                    {visibleStaff.length === 0 ? (
                      // T630: a filtered-empty names its filters and clears
                      // them in one tap; a truly empty directory says so.
                      staffStatusFilter === "deactivated" && deactivatedStaff.length === 0 ? (
                        <Empty
                          title="No deactivated accounts"
                          text={noDeactivatedText(canDeactivateHere)}
                          mark="quiet"
                          actions={
                            <button type="button" className="button" onClick={() => setStaffStatusFilter("current")}>
                              Show current staff
                            </button>
                          }
                        />
                      ) : staff.length > 0 && (query.trim() || site !== "All sites") ? (
                        <Empty
                          title="No staff match your search"
                          text={`Showing only: ${[staffStatusFilter === "deactivated" ? "deactivated accounts" : null, site !== "All sites" ? site : null, query.trim() ? `search \u201c${query.trim()}\u201d` : null].filter(Boolean).join(" \u00b7 ")}. ${staffInStatus.length} team member${staffInStatus.length === 1 ? "" : "s"} in your scope (${scopeHomes}) ${staffInStatus.length === 1 ? "is" : "are"} outside these filters.`}
                          mark="quiet"
                          actions={
                            <button
                              type="button"
                              className="button"
                              onClick={() => {
                                setQuery("");
                                setSite("All sites");
                              }}
                            >
                              Clear search
                            </button>
                          }
                        />
                      ) : (
                        <Empty
                          title="No team members yet"
                          text={
                            canInvite
                              ? "No staff are in your scope yet. Use Add member to invite the first one."
                              : "No staff are in your scope yet."
                          }
                          mark="quiet"
                        />
                      )
                    ) : (
                    <>
                    <p className="table-note">Readiness is the one READY / NOT READY verdict, read from each staff member's readiness requirements and New Hire Binder — the same verdict Team Compliance, My Compliance and the schedule show. {openRequirementsOf
                      ? "Open requirements counts the visible requirement register only; zero open requirements is not an all-clear result."
                      : "Requirements on Individuals\u2019 records are not counted here, because your role does not open those records."}</p>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Team member</th>
                            <th>Role and home</th>
                            <th>Readiness</th>
                            {openRequirementsOf && <th>Open requirements</th>}
                            {/* LIFEPATH-P4 (certificates) */}
                            {canViewCerts && <th>Certificates</th>}
                            {(canAssign || canResetPassword || canUnlockSignInHere || canDeactivateHere || canManagePipelineGrants || canManageAssignments) && <th>Access</th>}
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {visibleStaff.map((s) => (
                              <tr key={s.id}>
                                <td>
                                  <span className="person-cell">
                                    <Avatar name={s.name} />
                                    <span>
                                      <strong>{s.name}</strong>
                                      <span className="cell-sub">{s.username || s.email}</span>
                                      <StaffStatusBadge status={staffAccountStatus(s, centralTodayIso())} />
                                    </span>
                                  </span>
                                </td>
                                <td className="cell-wrap">
                                  {s.role}
                                  <span className="cell-sub">
                                    {s.siteId ? (
                                      <button
                                        type="button"
                                        className="text-button"
                                        onClick={() => openSiteDetail(s.siteId as string)}
                                      >
                                        {s.site}
                                      </button>
                                    ) : (
                                      s.site
                                    )}
                                  </span>
                                </td>
                                <td className="cell-wrap readiness-cell">
                                  {s.accountStatus === "deactivated"
                                    ? "Not counted"
                                    : <StaffReadinessLoaderCell staffId={s.id} roleKey={s.roleKey} compact />}
                                </td>
                                {openRequirementsOf && <td className="cell-wrap">{openRequirementsOf(s.name)}</td>}
                                {/* Body cells must follow the header order:
                                    Certificates, then Access. */}
                                {/* LIFEPATH-P4 (certificates) */}
                                {canViewCerts && (
                                  <td className="cell-wrap">
                                    <button
                                      className="text-button"
                                      onClick={() =>
                                        setCertStaff({ id: s.id, name: s.name })
                                      }
                                    >
                                      View
                                    </button>
                                    {certAlerts[s.id] !== undefined && (
                                      <span
                                        className={`badge ${certAlerts[s.id] < 0 ? "expired" : "due-soon"}`}
                                        style={{ marginLeft: 8 }}
                                      >
                                        {certAlerts[s.id] < 0
                                          ? "Expired"
                                          : `${certAlerts[s.id]}d left`}
                                      </span>
                                    )}
                                  </td>
                                )}
                                {(canAssign || canResetPassword || canUnlockSignInHere || canDeactivateHere || canManagePipelineGrants || canManageAssignments) && (
                                  <td>
                                    <button
                                      type="button"
                                      className="text-button"
                                      aria-label={`Manage access for ${s.name}`}
                                      onClick={() => setAccessStaffId(s.id)}
                                    >
                                      Manage access
                                    </button>
                                  </td>
                                )}
                                <td>
                                  <button
                                    className="icon-button"
                                    aria-label={`View assignments for ${s.name}`}
                                    title="View assignments"
                                    onClick={() => openAssignments(s.id)}
                                  >
                                    <ArrowUpRight size={17} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    </>
                    )}
                  </section>
                  {assignmentsStaff && (
                    <StaffAssignmentsDialog
                      member={assignmentsStaff}
                      canManage={canManageAssignments}
                      requirementCount={visibleRequirements.filter((r) => r.owner === assignmentsStaff.name).length}
                      onOpenRequirements={
                        pageVisible(session, "Requirements")
                          ? () => {
                              navigate("Requirements");
                              setQuery(assignmentsStaff.name);
                            }
                          : undefined
                      }
                      onOpenBinder={
                        pageVisible(session, "Employee Hub")
                          ? () => {
                              setHubFocusTab("binder");
                              setHubFocusStaff(assignmentsStaff.id);
                              navigate("Employee Hub");
                            }
                          : undefined
                      }
                      onChanged={notify}
                      onClose={closeAssignments}
                    />
                  )}
                  {/* LIFEPATH-P4 (certificates): staff-profile certificates section */}
                  {(() => {
                    const member = accessStaffId
                      ? [...staff, ...deactivatedStaff].find((m) => m.id === accessStaffId)
                      : undefined;
                    if (!member) return null;
                    const account = canDeactivateHere && (
                      <section>
                        <h3>Account</h3>
                        <StaffAccountControl
                          key={`${member.id}-account`}
                          userId={member.id}
                          name={member.name}
                          onChanged={notify}
                        />
                      </section>
                    );
                    // T664: with sign-in off there is no access to set; the
                    // one thing to do here is turn it back on.
                    if (member.accountStatus === "deactivated") {
                      return (
                        <Modal
                          title={`Access for ${member.name}`}
                          onClose={() => setAccessStaffId(null)}
                        >
                          <div className="staff-access">
                            <p className="cell-sub">
                              {member.role} · {member.site || "No assigned site"} ·{" "}
                              {member.username || member.email}
                            </p>
                            {account || (
                              <p>This account is deactivated. Sign-in is off and records are kept.</p>
                            )}
                          </div>
                        </Modal>
                      );
                    }
                    return (
                      <Modal
                        title={`Access for ${member.name}`}
                        onClose={() => setAccessStaffId(null)}
                      >
                        <div className="staff-access">
                          <p className="cell-sub">
                            {member.role} · {member.site || "No assigned site"} ·{" "}
                            {member.username || member.email}
                          </p>
                          {canAssign && (
                            <section>
                              <h3>Role and home</h3>
                              <p className="cell-sub">Pick the role, then the home it applies to.</p>
                              <AssignRoleControl
                                userId={member.id}
                                roleKey={member.roleKey}
                                siteId={member.siteId}
                                expiresOn={member.expiresOn}
                                onAssigned={notify}
                              />
                            </section>
                          )}
                          {canManageAssignments && (
                            <section>
                              <h3>Extra houses and people</h3>
                              <p className="cell-sub">
                                Give {member.name} more houses or people to work with, alongside their home house.
                                Every change is logged.
                              </p>
                              <StaffAssignmentsControl
                                key={`${member.id}-assignments`}
                                userId={member.id}
                                name={member.name}
                                homeSiteName={member.siteId ? member.site : ""}
                                onChanged={notify}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>PCSP pipeline permissions</h3>
                              <p className="cell-sub">
                                Grant these to anyone, whatever their role. Every change is logged.
                              </p>
                              <PipelineGrantsControl
                                key={member.id}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Protected cover sheet values</h3>
                              <p className="cell-sub">
                                Full SSN, date of birth and driver’s license number. HR holds this by default; grant it to
                                anyone else here. Every grant, revoke and reveal is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-protected`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={PROTECTED_VALUE_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Who can manage houses and people</h3>
                              <p className="cell-sub">
                                Administrators hold this by default; grant it to anyone else here. Every grant and
                                revoke is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-assignment-grant`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={STAFF_ASSIGNMENT_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Payroll</h3>
                              <p className="cell-sub">
                                HR and administrators hold these by default. Grant any of them to anyone else here.
                                Every grant and revoke is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-payroll`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={PAYROLL_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Time clock</h3>
                              <p className="cell-sub">
                                HR and administrators hold these by default. Grant either of them to anyone else
                                here. Every grant and revoke is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-timeclock`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={TIMECLOCK_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Intake</h3>
                              <p className="cell-sub">
                                Saving intake drafts and activating Individuals. Administrators, program managers,
                                house managers and nurses hold these by default; grant them to anyone else here.
                                Every grant and revoke is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-intake-grant`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={INTAKE_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Time exceptions</h3>
                              <p className="cell-sub">
                                The exception queue for missed punches and other time problems. Administrators, HR,
                                program managers and house managers hold it by default; grant it to anyone else here.
                                They see only the houses they already work in. Every grant and revoke is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-time-exceptions`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={TIME_EXCEPTION_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {/* T528 / T534: the move and discharge keys are
                              grantable per person (set_pipeline_permission_grant
                              carries both); without these sections they could
                              only be switched for a whole role. */}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Moving people between houses</h3>
                              <p className="cell-sub">
                                Administrators and program managers hold this by default; grant it to anyone else
                                here. Every grant, revoke and move is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-transfer-grant`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={TRANSFER_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManagePipelineGrants && (
                            <section>
                              <h3>Discharging people</h3>
                              <p className="cell-sub">
                                Administrators and program managers hold this by default; grant it to anyone else
                                here. Holders can also read discharged people’s charts. Every grant, revoke and
                                discharge is logged.
                              </p>
                              <PipelineGrantsControl
                                key={`${member.id}-discharge-grant`}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onChanged={notify}
                                keys={DISCHARGE_GRANT_KEYS}
                                showHistory={false}
                              />
                            </section>
                          )}
                          {canManageQaAuditorGrants(session) && (
                            <section>
                              <h3>QA auditor</h3>
                              <QaAuditorGrantControl
                                userId={member.id}
                                roleKey={member.roleKey}
                                onChanged={notify}
                              />
                            </section>
                          )}
                          {canUnlockSignInHere && (
                            <section>
                              <h3>Sign-in</h3>
                              <SignInLockControl
                                key={`${member.id}-sign-in`}
                                userId={member.id}
                                name={member.name}
                                onUnlocked={notify}
                              />
                            </section>
                          )}
                          {canResetPassword && (
                            <section>
                              <h3>Password</h3>
                              <ResetPasswordControl
                                key={member.id}
                                userId={member.id}
                                name={member.name}
                                roleKey={member.roleKey}
                                onReset={notify}
                              />
                            </section>
                          )}
                          {account}
                        </div>
                      </Modal>
                    );
                  })()}
                  {certStaff && (
                    <StaffCertificatesModal
                      staffName={certStaff.name}
                      userId={certStaff.id}
                      onClose={() => setCertStaff(null)}
                    />
                  )}
                </>
              )}
              {page === "Documents" && (
                <>
                  <PageHeading title="Documents">
                    {canUpload && (
                    <button
                      className="button primary"
                      onClick={() => setModal("upload")}
                    >
                      <Upload size={16} /> Add document
                    </button>
                    )}
                  </PageHeading>
                  <div className="tabs">
                    {[
                      "All statuses",
                      "Active",
                      "Pending review",
                      "Archived",
                    ].map((s) => (
                      <button
                        key={s}
                        className={status === s ? "selected" : ""}
                        onClick={() => setStatus(s)}
                      >
                        {s === "All statuses" ? "All documents" : s}
                      </button>
                    ))}
                  </div>
                  <section className="panel">
                    <div className="filter-bar">
                      <div className="input-search">
                        <Search size={17} />
                        <input
                          aria-label="Search documents"
                          placeholder="Search name, individual or expiry…"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </div>
                      <span className="muted">
                        Version history is always retained
                      </span>
                    </div>
                    {visiblePlans.length === 0 ? (
                      <Empty
                        title="No documents match your search"
                        text={/expir/i.test(query)
                          ? "Only documents with a recorded expiry date can be found this way. Clear the filters to see every document."
                          : "Try a different search, or clear the search and status filter to see every document."}
                        mark="quiet"
                        actions={
                          <button
                            type="button"
                            className="button"
                            onClick={() => {
                              setQuery("");
                              setStatus("All statuses");
                              setSite("All sites");
                            }}
                          >
                            Clear filters
                          </button>
                        }
                      />
                    ) : (
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Document</th>
                            <th>Individual</th>
                            <th>Site</th>
                            <th>Version</th>
                            <th>Effective date</th>
                            <th>Expiry date</th>
                            <th>Uploaded</th>
                            <th>Status</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {visiblePlans
                            .map((p) => (
                              <tr key={p.id}>
                                <td>
                                  <button
                                    className="document-name"
                                    onClick={() => setPlan(p)}
                                  >
                                    <span className="file-icon">
                                      <FileText size={18} />
                                    </span>
                                    <span>
                                      <strong>{p.name}</strong>
                                      <small>
                                        {p.pages} {p.pages === 1 ? "page" : "pages"}
                                        {demoMode ? " · Sample document record" : ""}
                                      </small>
                                    </span>
                                  </button>
                                </td>
                                <td>{p.person}</td>
                                <td>{p.site}</td>
                                <td>
                                  <span className="version">{p.version}</span>
                                </td>
                                <td>{documentDateLabel(p.effective)}</td>
                                <td><ExpiryNote plan={p} /></td>
                                <td>{documentDateLabel(p.uploadedAt)}</td>
                                <td>
                                  <Badge status={p.status} />
                                </td>
                                <td>
                                  <button
                                    className="icon-button"
                                    aria-label={`Open ${p.name} ${p.version}`}
                                    onClick={() => setPlan(p)}
                                  >
                                    <ArrowUpRight size={17} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                    )}
                  </section>
                </>
              )}
              {page === "Audit center" && (
                <>
                  <PageHeading title="Audit">
                    <span className="audit-mode">
                      <LockKeyhole size={15} /> Read-only
                    </span>
                  </PageHeading>
                  <section className="panel audit-filters">
                    <label>
                      Program site
                      <select
                        value={site}
                        onChange={(e) => {
                          setSite(e.target.value);
                          setAuditPerson("All individuals");
                          setAuditOwner("All staff");
                        }}
                      >
                        <option>All sites</option>
                        {sites.map((s) => (
                          <option key={s.name}>{s.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Individual
                      <select
                        value={auditPerson}
                        onChange={(e) => setAuditPerson(e.target.value)}
                      >
                        <option>All individuals</option>
                        {individuals
                          .filter(
                            (p) => site === "All sites" || p.site === site,
                          )
                          .map((p) => (
                            <option key={p.id} value={p.id}>{personLabel(p, individuals)}</option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Staff member
                      <select
                        value={auditOwner}
                        onChange={(e) => setAuditOwner(e.target.value)}
                      >
                        <option>All staff</option>
                        {staff.map((s) => (
                          <option key={s.id} value={s.id}>{personLabel(s, staff)}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Category
                      <select
                        value={auditCategory}
                        onChange={(e) => setAuditCategory(e.target.value)}
                      >
                        <option>All categories</option>
                        {categories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Due from
                      <input
                        type="date"
                        value={auditFrom}
                        onChange={(e) => setAuditFrom(e.target.value)}
                      />
                    </label>
                    <label>
                      Due through
                      <input
                        type="date"
                        value={auditTo}
                        onChange={(e) => setAuditTo(e.target.value)}
                      />
                    </label>
                    {/* T655: beside the filters it clears, so it is never
                        down the page under the floating navigation. */}
                    {auditItems.length < visibleRequirements.length && (
                      <button type="button" className="button audit-filters-clear" onClick={clearAuditFilters}>
                        Clear audit filters
                      </button>
                    )}
                  </section>
                  {auditFrom > auditTo && (
                    <div className="inline-error">
                      The end date must be on or after the start date.
                    </div>
                  )}
                  <div className="audit-summary">
                    <div>
                      <strong>{auditItems.length}</strong>
                      <span>Matching requirements</span>
                    </div>
                    <div>
                      <strong className="positive">
                        {metrics(auditItems).done}
                      </strong>
                      <span>Completion records</span>
                    </div>
                    <div>
                      <strong className="overdue-text">
                        {
                          auditItems.filter((r) => r.status !== "Compliant")
                            .length
                        }
                      </strong>
                      <span>Open or pending items</span>
                    </div>
                    {canExportAudit && (
                    <>
                    <button
                      className="button"
                      disabled={!auditItems.length || auditFrom > auditTo}
                      onClick={() => exportComplianceReport(auditItems)}
                    >
                      <Download size={17} /> Export compliance report
                    </button>
                    <button
                      className="button primary"
                      disabled={!auditItems.length || auditFrom > auditTo}
                      onClick={() => {
                        download(
                          auditRegisterCsvName(session?.agencyName ?? "Agency"),
                          exportCsv(auditItems, session?.agencyName),
                        );
                        notify(
                          "Your filtered audit register has been downloaded.",
                        );
                      }}
                    >
                      <Download size={17} /> Export audit register
                    </button>
                    </>
                    )}
                  </div>
                  <div className="quiet-note">
                    <CircleAlert size={15} /> Sample register only. Original
                    signed documents and secure auditor sharing are not
                    connected in this preview.
                  </div>
                  <section className="panel">
                    <RequirementTable
                      items={auditItems}
                      onSelect={selectRequirement}
                      empty={
                        <Empty
                          title={auditEmpty.title}
                          text={auditEmpty.text}
                          mark={auditEmpty.mark}
                          actions={
                            auditEmpty.filtered ? (
                              <button type="button" className="button" onClick={clearAuditFilters}>
                                Clear filters
                              </button>
                            ) : undefined
                          }
                        />
                      }
                    />
                  </section>
                </>
              )}
              {page === "Audit Me" && <CommandCenter />}
              {page === "Acknowledgments" && (
                <>
                  <PageHeading
                    title="Acknowledgments"
                    description="One sheet per person. Export includes anyone who has not signed."
                  />
                  <section className="panel ack-list">
                    {visiblePackets.length ? (
                      <div className="table-scroll">
                        <table data-stack="">
                          <thead>
                            <tr>
                              <th>Individual</th>
                              <th>Document</th>
                              <th>Signatures</th>
                              <th>Status</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {visiblePackets
                              .filter(
                                (item) =>
                                  site === "All sites" ||
                                  item.site.name === site,
                              )
                              .map((item) => (
                                <tr key={item.packet.id}>
                                  <td>
                                    <button
                                      className="table-title"
                                      onClick={() => openSheet(item)}
                                    >
                                      {plainText(item.individual.fullName)}
                                    </button>
                                    <span className="cell-sub">
                                      DOB {formatDateLong(item.individual.dateOfBirth)}
                                    </span>
                                  </td>
                                  <td data-label="Document">{item.packet.whatAcknowledging}</td>
                                  <td data-label="Signatures">{planSignatureLine(countSignatures(item.rows))}</td>
                                  <td data-label="Status">
                                    <Badge
                                      status={
                                        item.packet.status === "open"
                                          ? "Open"
                                          : "Archived"
                                      }
                                    />
                                  </td>
                                  <td>
                                    <button
                                      className="button"
                                      onClick={() => openSheet(item)}
                                    >
                                      Open sheet <ArrowRight size={14} />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <Empty
                        title="No acknowledgment sheets yet"
                        text={
                          session.roleKey === "dsp"
                            ? "No acknowledgment sheets are assigned to you."
                            : "Approve an uploaded PCSP to build a roster from assigned staff."
                        }
                      />
                    )}
                  </section>
                </>
              )}
              {page === "Activity log" && (
                <>
                  <PageHeading title="Activity" />
                  <ActivityTabs>
                  <ActivityLog
                    activity={data.activity}
                    search={activitySearch}
                    load={activityLoad}
                  />
                  <p className="quiet-note">
                    Every entry here is written to your agency&apos;s server
                    audit trail the moment the work happens — who did it, what
                    changed, and when. Entries are append-only and cannot be
                    edited from this page.
                  </p>
                  </ActivityTabs>
                </>
              )}
              {page === "Platform" && (
                <OperatorHome session={session} onNavigate={navigate} onSaved={notify} />
              )}
              {page === "Agencies" && (
                <OperatorAgencies
                  onSaved={notify}
                  onOpenSettings={(id) => {
                    setOperatorAgencyId(id);
                    navigate("Settings");
                  }}
                />
              )}
              {page === "Settings" && session.platformAdmin && (
                <OperatorSettings
                  session={session}
                  hosted={usingHostedBackend}
                  initialAgencyId={operatorAgencyId}
                  onNavigate={navigate}
                  onOpenAi={(id) => {
                    setOperatorAgencyId(id);
                    navigate("AI settings");
                  }}
                  onSaved={notify}
                />
              )}
              {page === "Roles & access" && (
                <RolesAccessPage onSaved={notify} />
              )}
                            {/* LIFEPATH-P2-PAGE (training engine) */}
              {page === "Training" && <StaffCompliancePage onSaved={notify} />}
              {/* LIFEPATH-P3-PAGE (delegation forms) */}
              {page === "Delegations" && <DelegationsPage />}
              {/* LIFEPATH-P4-PAGE (certificates) */}
              {page === "Certificates" && <CertificateManager />}
              {/* LIFEPATH-P5-PAGE (HM weekly checklist) */}
              {page === "Weekly checklist" && <HmWeeklyChecklistPage />}
              {page === "Checklist assignments" && <ChecklistAssigner />}
              {/* LIFEPATH-P6-PAGE (med supply forecast) */}
              {page === "Supply forecast" && <MedInventoryPage />}
              {page === "Controlled counts" && (
                <ControlledCountsPage
                  initialSiteId={countSiteId ?? workspace?.sites.find((row) => row.name === site)?.id}
                  onSiteChange={openControlledCounts}
                />
              )}
              {page === "Medication orders" && (
                <MedicationOrdersPage individuals={individuals} onOpenPerson={openPersonChart} />
              )}
              {/* LIFEPATH-P7-PAGE (mileage tracking) */}
              {page === "Mileage" && <MileagePage />}
              {/* HR-EMPLOYEE-HUB-PAGE (2026-09-16) */}
              {page === "Scheduling" && <SchedulingPage
                  onNavigate={navigate}
                  onOpenHubTab={(tab) => {
                    setHubFocusTab(tab);
                    navigate("Employee Hub");
                  }}
                />}
              {page === "Employee Hub" && (
                <EmployeeHubPage
                  focusTab={hubFocusTab}
                  focusSubview={hubFocusSubview}
                  focusStaffId={hubFocusStaff}
                  onFocusHandled={() => {
                    setHubFocusTab(null);
                    setHubFocusSubview(null);
                    setHubFocusStaff(null);
                  }}
                  onTabChange={(tab) => {
                    // T171 tab leg: the address names the open tab, so a
                    // reload (desktop or over the phone shell) comes back
                    // to it. Replaced, not pushed: switching tabs is not a
                    // page change, so Back still leaves the hub as before.
                    if (parseRouteHash(window.location.hash)?.page !== "Employee Hub") return;
                    const next = routeHash({ page: "Employee Hub", hubTab: tab ?? undefined });
                    if (window.location.hash !== next) {
                      window.history.replaceState(window.history.state, "", next);
                    }
                  }}
                />
              )}
              {/* MESSAGING-PAGE: staff inbox (participants only). */}
              {page === "Messages" && (
                <MessagesPage
                  threadId={messageThreadId}
                  onThreadChange={(threadId, options) => openMessageThread(threadId, options)}
                  onOpenIndividual={(individualId) => {
                    const target = workspace.individuals.find(
                      (item) => item.id === individualId,
                    );
                    if (target) openPersonChart({ individualId });
                  }}
                />
              )}
              {page === "Recognition" && <RecognitionPage />}
              {page === "AI settings" && (
                <OperatorAiSettings initialAgencyId={operatorAgencyId} onSaved={notify} />
              )}
              {/* PCSP-DOCUMENTS-MOUNT (2026-11-12): AI document ingestion.
                  Page gates live in pageVisible (documents.upload for the
                  upload card, documents.review for the review queue); the
                  components re-check the same permissions themselves. */}
              {page === "Document upload" && (
                <DocumentUploadCard onUploaded={handleDocumentUploaded} />
              )}
              {page === "Extraction review" && (
                <ExtractionReviewPage
                  initialUploadId={extractionUploadId}
                  onSelectUpload={openReview}
                  onOpenChart={openPersonChart}
                />
              )}
              {/* QA-AUDIT-PAGE (2026-09-14) */}
              {page === "QA Review" && <QaAuditsPage />}
              {page === "Report Library" && (
                <ReportLibraryPage />
              )}
              {page === "Settings" && !session.platformAdmin && (
                <AgencySettings
                  session={session}
                  phone={inMobileContext}
                  content={{
                    organization: (
                      <>
                    <div className="settings-row">
                      <span>
                        <strong>Provider code</strong>
                        <small>
                          {session.agencyCode} is how every staff member signs
                          in. It cannot be changed after setup.
                        </small>
                      </span>
                      <Badge status={session.agencyCode} />
                    </div>
                        <AgencyIdentitySettings onSaved={notify} />
                        <AgencyLogoSettings onSaved={notify} />
                      </>
                    ),
                    session: <IdleTimeoutSettings canEdit={session.roleKey === "administrator"} onSaved={notify} />,
                    access: (
                    <div className="settings-row">
                      <span>
                        <strong>Access and permissions</strong>
                        <small>
                          What each role can see and do.
                        </small>
                      </span>
                      {canManageRoles ? (
                        <button
                          className="button"
                          onClick={() => navigate("Roles & access")}
                        >
                          <KeyRound size={16} /> Roles & access
                        </button>
                      ) : canInvite ? (
                        <button
                          className="button"
                          onClick={() => setModal("invite")}
                        >
                          <UserPlus size={16} /> Add member
                        </button>
                      ) : (
                        <LockKeyhole size={20} />
                      )}
                    </div>
                    ),
                    compliance: (
                      <>
                        <MonthlyDueSettings onSaved={notify} />
                        <TrainingTemplateSettings onSaved={notify} />
                        <SettingsDiscoverySection session={session} area="compliance" onOpen={openSettingsTarget} />
                    {canExportAudit && (
                      <div className="settings-row">
                        <span>
                          <strong>Compliance report</strong>
                          <small>
                            PDF of scores, site breakdown, and the current
                            requirement register
                            {site !== "All sites" ? ` for ${site}` : ""}.
                          </small>
                        </span>
                        <button
                          className="button"
                          onClick={() => exportComplianceReport()}
                        >
                          <Download size={16} /> Export compliance report
                        </button>
                      </div>
                    )}
                      </>
                    ),
                    rules: <AgencyAdminRules session={session} onSaved={notify} />,
                    hr: <SettingsDiscoverySection session={session} area="hr" onOpen={openSettingsTarget} />,
                    signatures: <SignatureSettingsSection onSaved={notify} />,
                    homes: (
                      <>
                        {["administrator", "program_manager", "house_manager"].includes(session.roleKey) && (
                          <div className="settings-row">
                            <span>
                              <strong>Shift times and home facts</strong>
                              <small>{programSiteCountLabel(sites.length)}</small>
                              <small>Set on each home’s own page. Agency rules apply to every home.</small>
                            </span>
                            <button className="button" onClick={() => navigate("Sites & programs")}>
                              Open homes
                            </button>
                          </div>
                        )}
                        {/* D64 ripple: offered only to holders of timeclock.manage_remote_punch. */}
                        {seesHousePhoneClock(session) && <HousePhoneClockSettings onSaved={notify} />}
                        {/* D71 GPS clock-in: the house pin, same permission as the phone clock switch. */}
                        {seesHousePhoneClock(session) && <HouseGpsPinSettings onSaved={notify} />}
                      </>
                    ),
                    personal: (
                      <>
                        <div className="settings-row">
                          <span>
                            <strong>Profile and signature</strong>
                            <small>Signed in as {plainText(session.fullName)} ({session.username}).</small>
                          </span>
                          <button className="button" onClick={() => setModal("profile")}>
                            Open your account
                          </button>
                        </div>
                        <DeleteAccountSection onDelete={deleteAccount} />
                      </>
                    ),
                  }}
                  footer={!usingHostedBackend && (
                    <section className="panel settings-section" aria-label="Advanced">
                    {/* Secondary/destructive chrome collapses by default so
                        Settings reads as sections, not one long list (#110 Cut A).
                        Wave 7N (batches 76/78): this section carries the
                        local sample workspace's reset — in the hosted app
                        there is no reset to offer, so the section (and its
                        "workspace reset" label) does not render for
                        anyone; in local mode the reset itself is
                        administrator-only (canResetSampleWorkspace). */}
                    {!usingHostedBackend && (
                      <Disclosure
                        label="Advanced &amp; data"
                        summary={
                          canResetWorkspace
                            ? "Data handling · workspace reset"
                            : "Data handling"
                        }
                      >
                        <div className="settings-row">
                          <span>
                            <strong>Data handling</strong>
                            <small>
                              Use fictional records only. This preview is not
                              configured to store sensitive care data.
                            </small>
                          </span>
                          <ShieldCheck size={20} />
                        </div>
                        {canResetWorkspace && (
                          <button
                            className="button danger"
                            onClick={() => setModal("reset")}
                          >
                            <RotateCcw size={16} /> Reset sample workspace
                          </button>
                        )}
                      </Disclosure>
                    )}
                    </section>
                  )}
                />
              )}
              {page === "Help" && (
                <HelpPage
                  demoMode={demoMode}
                  onRestartTour={() => setTourOpen(true)}
                />
              )}
              {page === "Scores guide" && session && (
                <ScoresGuidePage onBack={() => navigate("Employee Hub")} />
              )}
            </>
          )}
          </Suspense>
        </main>
        {demoMode && (
          <div className="demo-strip">
            <span className="demo-dot" /> INTERACTIVE PREVIEW{" "}
            <span>Fictional records. Real possibilities.</span>
            <button onClick={() => navigate("Help")}>
              About this workspace <ArrowUpRight size={12} />
            </button>
          </div>
        )}
      </div>
      {demoMode && tourOpen && (
        <DemoTour onNavigate={navigate} onExit={closeTour} />
      )}
      {selected && (
        <Modal
          title={
            selected.status === "Pending review"
              ? "Review requirement"
              : "Requirement details"
          }
          onClose={() => setSelectedId(null)}
        >
          <div className="detail-status">
            <span className="detail-status-left">
              <Badge status={selected.status} />
            </span>
            {!auditMode && canManage && selected.status !== "Compliant" && (
              <button className="link-button" onClick={openEdit}>
                <PenLine size={14} /> Edit
              </button>
            )}
          </div>
          <h2 className="detail-title">{selected.title}</h2>
          <p className="detail-subtitle">
            {selected.person} · {selected.site}
          </p>
          <div className="detail-grid">
            <div>
              <small>Responsible person</small>
              <strong>{selected.owner}</strong>
              <span>{selected.role}</span>
            </div>
            <div>
              <small>Due date</small>
              <strong>{formatDateLong(selected.due)}</strong>
              <span>{selected.frequency}</span>
            </div>
          </div>
          <h3 className="section-label">Source of this requirement</h3>
          <SourceCard item={selected} onClick={() => setModal("source")} />
          {selected.status === "Compliant" ? (
            <div className="evidence-confirmed">
              <CheckCheck size={20} />
              <div>
                <strong>Completion evidence recorded</strong>
                <p>{selected.evidence}</p>
                <small>
                  {selected.completedAt
                    ? new Date(selected.completedAt).toLocaleString()
                    : ""}
                </small>
              </div>
            </div>
          ) : selected.status === "Pending review" ? (
            <>
              <div className="review-callout">
                <Sparkles size={20} />
                <div>
                  <strong>Your judgment comes first.</strong>
                  <p>
                    Confirm the source, owner, frequency, and due date. This
                    draft will become an active obligation only when you approve
                    it.
                  </p>
                </div>
              </div>
              {!auditMode && canManage && (
                <>
                  <label className="form-label">
                    Assign responsibility
                    <select
                      value={
                        staff.find((s) => s.id === selected.ownerUserId)?.id ?? ""
                      }
                      onChange={async (e) => {
                        try {
                          await api.reassignRequirement(
                            selected.id,
                            e.target.value,
                          );
                          await refresh();
                        } catch (err) {
                          setFormError((err as Error).message);
                        }
                      }}
                    >
                      {staff
                        .filter(
                          (s) =>
                            s.site === selected.site || s.site === "Agency-wide",
                        )
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {personLabel(s, staff)}
                          </option>
                        ))}
                    </select>
                    <span className="form-help">
                      Only staff assigned to {selected.site} or agency-wide are
                      listed.
                    </span>
                  </label>
                  <button
                    className="button primary full"
                    onClick={() =>
                      setConfirm({
                        title: "Approve this requirement?",
                        body: `“${selected.title}” will become an active obligation for ${selected.owner}. Earlier plan versions are retained.`,
                        action: "Approve & activate",
                        run: approve,
                      })
                    }
                  >
                    <Check size={17} /> Approve & activate requirement
                  </button>
                </>
              )}
            </>
          ) : !auditMode && canCompleteWork ? (
            <>
              <h3 className="section-label">Record a completion</h3>
              <p className="form-help">
                Describe the evidence or enter its reference. Saving this
                confirms completion in the sample workspace.
              </p>
              <label className="form-label">
                Completion evidence
                <textarea
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                  placeholder="e.g. Signed acknowledgment on file, reference ACK-2026-014"
                  rows={3}
                  required
                />
              </label>
              {formError && (
                <p className="inline-error" role="alert">
                  {formError}
                </p>
              )}
              <button
                className="button primary full"
                onClick={() => {
                  if (!evidence.trim()) {
                    setFormError("A completion record is required.");
                    return;
                  }
                  setFormError("");
                  setConfirm({
                    title: "Mark this requirement complete?",
                    body: `“${selected.title}” will be recorded as complete with the evidence entered above.`,
                    action: "Save completion",
                    run: finishRequirement,
                  });
                }}
              >
                <CheckCheck size={17} /> Save completion evidence
              </button>
            </>
          ) : (
            <div className="quiet-note">
              <LockKeyhole size={15} /> Audit mode displays records without
              editing.
            </div>
          )}
        </Modal>
      )}
      {confirm && (
        <Modal title={confirm.title} onClose={() => setConfirm(null)}>
          <p className="confirm-body">{confirm.body}</p>
          <div className="confirm-actions">
            <button className="button" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              className="button primary"
              onClick={() => {
                const run = confirm.run;
                setConfirm(null);
                run();
              }}
            >
              {confirm.action}
            </button>
          </div>
        </Modal>
      )}
      {editDraft && selected && (
        <Modal title="Correct requirement" onClose={() => setEditDraft(null)}>
          <p className="form-help">
            Fix a title, owner, due date, or frequency. The correction is
            written to the audit trail, so the original record is never
            silently rewritten.
          </p>
          <label className="form-label">
            Title
            <input
              value={editDraft.title}
              onChange={(e) =>
                setEditDraft({ ...editDraft, title: e.target.value })
              }
              required
            />
          </label>
          <div className="form-two">
            <label className="form-label">
              Owner
              <select
                value={editDraft.ownerUserId}
                onChange={(e) =>
                  setEditDraft({ ...editDraft, ownerUserId: e.target.value })
                }
              >
                {staff
                  .filter(
                    (s) =>
                      s.site === selected.site || s.site === "Agency-wide",
                  )
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {personLabel(s, staff)}
                    </option>
                  ))}
              </select>
            </label>
            <label className="form-label">
              Due date
              <input
                type="date"
                value={editDraft.due}
                onChange={(e) =>
                  setEditDraft({ ...editDraft, due: e.target.value })
                }
                required
              />
            </label>
          </div>
          <label className="form-label">
            Frequency
            <select
              value={editDraft.frequency}
              onChange={(e) =>
                setEditDraft({ ...editDraft, frequency: e.target.value })
              }
            >
              <option>On plan update</option>
              <option>Daily</option>
              <option>Weekly</option>
              <option>Monthly</option>
              <option>Annually</option>
              <option>One time</option>
            </select>
          </label>
          {formError && (
            <p className="inline-error" role="alert">
              {formError}
            </p>
          )}
          <div className="confirm-actions">
            <button className="button" onClick={() => setEditDraft(null)}>
              Cancel
            </button>
            <button className="button primary" onClick={saveEdit}>
              Save correction
            </button>
          </div>
        </Modal>
      )}
      {plan && (
        <Modal title="Document record & history" onClose={() => setPlan(null)}>
          <div className="detail-status">
            <Badge status={plan.status} />
            <span>{plan.version}</span>
          </div>
          <h2 className="detail-title">{plan.name}</h2>
          <p className="detail-subtitle">
            {plan.person} · {plan.site} · {plan.pages} {plan.pages === 1 ? "page" : "pages"} · Effective{" "}
            {documentDateLabel(plan.effective)} · Uploaded {documentDateLabel(plan.uploadedAt)}
          </p>
          <ExpiryNote plan={plan} />
          <EarlierNameNote plan={plan} />
          <DocumentFileActions key={plan.id} plan={plan} />
          {demoMode && !plan.hasFile && (
          <div className="review-callout">
            <FileText size={22} />
            <div>
              <strong>Sample document record</strong>
              <p>
                This preview contains a document index and linked requirements.
                An original PDF is not stored or available for this fictional
                record.
              </p>
            </div>
          </div>
          )}
          <h3 className="section-label">Version history</h3>
          <div className="version-list">
            {versionsOf(data.plans, plan)
              .map((p) => (
                <div key={p.id}>
                  <span>
                    <strong>{p.version}</strong>
                    <small>
                      Effective {documentDateLabel(p.effective)}
                      {p.expires ? ` · Expiry date ${documentDateLabel(p.expires)}` : ""}
                    </small>
                  </span>
                  <Badge status={p.status} />
                </div>
              ))}
          </div>
          <button
            className="button full"
            onClick={() => {
              setPlan(null);
              setChartPersonId(null);
              navigate("Requirements");
              setQuery(plan.person);
            }}
          >
            View related requirements <ArrowRight size={16} />
          </button>
        </Modal>
      )}
      {modal === "add-site" && (
        <Modal title="Add a program site" onClose={() => setModal(null)}>
          <AddSiteForm
            onCreated={(name) => {
              setModal(null);
              setSite(name);
              notify(`${name} is ready. Add individuals to this home next.`);
            }}
          />
        </Modal>
      )}
      {modal === "add-person" && (
        <Modal
          title="Add an individual"
          onClose={() => {
            setModal(null);
            setAddPersonSiteId(null);
          }}
        >
          <AddIndividualForm
            initialSiteId={
              addPersonSiteId ??
              (site !== "All sites"
                ? sites.find((row) => row.name === site)?.id ?? null
                : null)
            }
            onCreated={(created, uploaded, siteName, followUp) => {
              setAddPersonSiteId(null);
              setModal(null);
              revealCreatedSite(siteName);
              if (!followUp && uploaded) {
                openPersonChart(created);
                notify(`Individual added to ${siteName}. The PCSP is in Review queue.`);
                return;
              }
              finishIntake(created, siteName, followUp);
            }}
          />
        </Modal>
      )}
      {(modal === "upload" || modal === "new") && (
        <CreateForm
          upload={modal === "upload"}
          onClose={() => setModal(null)}
          individuals={individuals}
          staff={staff}
          sites={sites}
          preferredSiteName={site === "All sites" ? "" : site}
          plans={data.plans}
          onSave={async (payload) => {
            if (payload.file) {
              await api.uploadDocument({
                individualId: payload.individualId,
                file: payload.file,
                kind: payload.documentKind,
                title: payload.documentTitle,
                expiresOn: payload.expiresOn,
                pageCount: payload.pageCount,
                effectiveOn: payload.dueOn,
                requirementTitle: payload.title,
                category: payload.category,
                ownerUserId: payload.ownerUserId,
                dueOn: payload.dueOn,
                frequency: payload.frequency,
                sourcePage: payload.sourcePage,
              });
            } else {
              await api.createRequirementDraft({
                individualId: payload.individualId,
                title: payload.title,
                category: payload.category,
                ownerUserId: payload.ownerUserId,
                source: payload.source,
                sourcePage: payload.sourcePage,
                dueOn: payload.dueOn,
                frequency: payload.frequency,
              });
            }
            await refresh();
            setModal(null);
            // The Review queue is scoped by the same global site filter:
            // reveal the draft's house or the new draft is hidden there.
            const draftPerson = individuals.find(
              (p) => p.id === payload.individualId,
            );
            if (draftPerson) revealCreatedSite(draftPerson.site);
            navigate("Review queue");
            notify(
              "Draft created. Review and approve it before it becomes active.",
            );
          }}
        />
      )}
      {modal === "source" && selected && (
        <Modal title="Source reference" onClose={() => setModal(null)}>
          <span className="file-icon">
            <FileText size={24} />
          </span>
          <h2 className="detail-title">{selected.source}</h2>
          <p>
            Page {selected.page} · {selected.category}
          </p>
          <div className="review-callout">
            <BookOpen size={22} />
            <div>
              <strong>Requirement linked to this source</strong>
              <p>{selected.title}</p>
              <p>
                Responsible: {selected.owner}
                <br />
                Frequency: {selected.frequency}
                <br />
                Individual: {selected.person}
              </p>
            </div>
          </div>
          <p className="form-help">
            This is a sample source reference. The original document text is not
            included in the preview; always verify a real obligation against its
            approved source.
          </p>
        </Modal>
      )}
      {modal === "copilot" && (
        <Modal title="Ask Complyrer" onClose={() => setModal(null)}>
          <div className="copilot-welcome">
            <span>
              <Sparkles size={26} />
            </span>
            <h2>Ask about an individual, site, or requirement</h2>
          </div>
          <div className="copilot-disclosure">
            {copilotDisclosure(demoMode, site)}
          </div>
          <div className="suggested-questions">
            {copilotSuggestions({
              demoMode,
              individuals,
              requirements: scoped,
            }).map((q) => (
              <button key={q} onClick={() => askCopilot(q)}>
                {q}
                <ArrowUpRight size={15} />
              </button>
            ))}
          </div>
          {answer && (
            <div className="copilot-answer" aria-live="polite">
              <strong>
                <Sparkles size={15} /> From your compliance records
              </strong>
              <p>{answer.text}</p>
              {answer.people?.map((p) => (
                <button className="answer-source" key={p.id} onClick={() => askCopilot(p.question, p.id)}>
                  {p.label}
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ))}
              {answer.items.map((r) => (
                <button
                  className="answer-source"
                  key={r.id}
                  onClick={() => {
                    setModal(null);
                    selectRequirement(r);
                  }}
                >
                  <span>
                    {r.title}
                    <small>
                      {r.person} · {r.owner} · {r.source}, p. {r.page}
                    </small>
                  </span>
                  <Badge status={r.status} />
                </button>
              ))}
            </div>
          )}
          <form
            className="copilot-input"
            onSubmit={(e) => {
              e.preventDefault();
              if (copilotQuestion.trim()) askCopilot(copilotQuestion);
            }}
          >
            <input
              aria-label="Ask a compliance question"
              value={copilotQuestion}
              onChange={(e) => setCopilotQuestion(e.target.value)}
              placeholder="What would you like clarity on?"
            />
            <button
              aria-label="Send question"
              disabled={!copilotQuestion.trim()}
            >
              <ArrowRight size={18} />
            </button>
          </form>
        </Modal>
      )}
      {modal === "notifications" && (
        // T575: one frame — the Modal's title and close; the panel adds neither.
        <Modal title="Notifications" onClose={() => setModal(null)}>
          <NotificationsPanel {...notifications}
            onMarkRead={(id) => void notifications.markRead(id)}
            onMarkManyRead={(ids) => void notifications.markManyRead(ids)}
            onMarkAllRead={() => void notifications.markAllAsRead()}
            onRetry={() => void notifications.refresh()}
            onNavigate={(link, row) => {
              // T663: an event report notice opens that report.
              const reportId = eventReportNoticeId(row);
              if (reportId && pageVisible(session, "Event report")) {
                setModal(null);
                openEventReport(reportId);
                return;
              }
              const target = notificationDestination(link);
              if (!target || !pageVisible(session, target.page)) {
                notify("This notification's destination is unavailable for your current access.");
                return;
              }
              const individualId =
                target.individualId ??
                (row.entity_type === "shift_note" ? row.entity_id : null);
              const person = individualId
                ? workspace.individuals.find((item) => item.id === individualId)
                : undefined;
              setModal(null);
              // T591: a message notice opens its conversation. Rows stored
              // before the thread link carry "/messages"; their entity id
              // still names the thread.
              if (target.page === "Messages") {
                const threadId = messageNoticeThreadId(row);
                if (threadId) {
                  openMessageThread(threadId);
                  return;
                }
              }
              if (person && row.type.startsWith("appointment.")) {
                openPersonChart({ individualId: person.id }, APPOINTMENTS_TAB_ID, true);
                return;
              }
              if (person) {
                const hash = target.hash ?? (row.entity_type === "shift_note" ? "#chart-shift-notes" : null);
                const open = () => {
                  openPersonChart({ individualId: person.id }, undefined, true);
                  if (hash) landOnSection(hash.slice(1));
                };
                if (chartIsOpen(person.id)) open();
                else leavePage(open);
                return;
              }
              if (target.page === "Controlled counts" && target.siteId) {
                openControlledCounts(target.siteId);
                return;
              }
              if (target.page === "Employee Hub") {
                // D72: shift notices open My Schedule on that shift
                // (/hub/schedule#shift-<id>); schedulers land on Team Schedule.
                const hubSection = /^\/hub\/(candidates|binder|compliance|documents|cover-sheets|schedule|team-schedule|open-shifts)(?:#[\w-]+)?$/.exec(link)?.[1];
                leavePage(() => {
                  if (hubSection) setHubFocusTab(hubSection);
                  rememberShiftFocus(shiftIdFromLink(link));
                  navigate(target.page);
                });
                return;
              }
              navigate(target.page);
            }} />
          {alertItems.length > 0 && <h3 className="notif-priorities-title">Open priorities</h3>}
          {alertItems.length > 0 && (
            alertItems.map((r) => (
              <button
                key={r.id}
                className="notification-row"
                onClick={() => {
                  setModal(null);
                  selectRequirement(r);
                }}
              >
                <span className="risk-icon red">
                  <CircleAlert size={17} />
                </span>
                <span>
                  <strong>{r.title}</strong>
                  <small>
                    {r.person} · {r.site}
                  </small>
                </span>
                <Badge status={r.status} />
              </button>
            ))
          )}
        </Modal>
      )}
      {modal === "agency" && (
        <Modal title="Agency workspace" onClose={() => setModal(null)}>
          <div className="agency-modal">
            <AgencyMark
              name={session.agencyName}
              logoUrl={workspace.branding.logoUrl}
              size={48}
            />
            <div>
              <h2>{session.agencyName}</h2>
              <p>
                {usingHostedBackend
                  ? "Hosted agency workspace"
                  : "Fictional demonstration agency"}
              </p>
            </div>
            <Check size={20} />
          </div>
          <div className="agency-details">
            <span>{programSiteCountLabel(sites.length)}</span>
            <span>{individuals.length} individuals</span>
            <span>{staff.length} team members</span>
          </div>
          <p className="form-help">
            Each agency’s records are isolated. Access is limited by role and
            assignment.
          </p>
          <button
            className="button full"
            onClick={() => {
              setModal(null);
              leavePage(() => {
                setSite("All sites");
                navigate("Overview");
              });
            }}
          >
            View full agency overview <ArrowRight size={16} />
          </button>
        </Modal>
      )}
      {modal === "profile" && (
        <Modal title="Your profile" onClose={() => setModal(null)}>
          <div className="profile-heading">
            <Avatar name={session.fullName} color="peach" />
            <div>
              <h2>{plainText(session.fullName)}</h2>
              <p>
                {session.jobTitle} · {session.username}
              </p>
            </div>
          </div>
          <p>
            You are signed in to {session.agencyName}. Your role controls who
            you can see, what you can approve, and which acknowledgment rows you
            may sign.
          </p>
          <ProfileSignatureSection />
          <div className="profile-actions">
            <button
              className="button full"
              onClick={() => {
                setModal(null);
                navigate("Settings");
              }}
            >
              <Settings size={16} /> Workspace settings
            </button>
            <button
              className="button full"
              onClick={leaveAndSignOut}
            >
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </Modal>
      )}
      {modal === "invite" && (
        <Modal title="Add a member" onClose={() => setModal(null)}>
          <InviteMemberForm
            onCreated={() => {
              // The Staff directory is agency-wide: a member created while
              // a house filter or a search is active would stay hidden in
              // the list until a full reload (simulation batch 2). Reset
              // both so the new member is in the list when the dialog
              // closes.
              setSite("All sites");
              setQuery("");
              notify("Employee invitation prepared.");
            }}
          />
        </Modal>
      )}
      {modal === "reset" && canResetWorkspace && (
        <Modal title="Reset sample workspace?" onClose={() => setModal(null)}>
          <p>
            This removes your local demo changes, including draft requirements
            and completion notes, and restores the original fictional records.
          </p>
          <div className="modal-actions">
            <button className="button" onClick={() => setModal(null)}>
              Keep my changes
            </button>
            <button
              className="button danger"
              onClick={async () => {
                await api.resetWorkspace();
                await signOut();
                setModal(null);
                setSite("All sites");
                notify("The original sample workspace has been restored.");
              }}
            >
              Reset sample data
            </button>
          </div>
        </Modal>
      )}
      {packet && (
        <Modal
          title="PCSP acknowledgment sheet"
          onClose={closeSheet}
          wide
        >
          <AcknowledgmentSheet
            detail={
              workspace.packets.find((item) => item.packet.id === packet.packet.id) ??
              packet
            }
            document={data.plans.find((item) => item.id === packet.version.id)}
            onClose={closeSheet}
          />
        </Modal>
      )}
      {/* Platform bottom navigation (mobile context only): the same
          role-gated pill the shell carries, across the regular pages.
          T582: it stays on the Weekly checklist too (hiding it made the
          page read as leaving the phone view); the checklist's sign-&-submit
          bar floats just above it. Hidden whenever a dialog is open, so it
          can never cover a save action. */}
      {inMobileContext && session.platformAdmin && modal === null && confirm === null && (
        <WhileDrawerClosed>
          <OperatorBottomNav page={page} onNavigate={navigate} onMore={() => setDrawerOpen(true)} />
        </WhileDrawerClosed>
      )}
      {inMobileContext &&
        !session.platformAdmin &&
        modal === null &&
        confirm === null &&
        editDraft === null &&
        plan === null &&
        packet === null &&
        certStaff === null &&
        !tourOpen && (
          <WhileDrawerClosed>
          <PlatformBottomNav
            session={session}
            queueCount={personalItems.length}
            messageCount={messageUnread}
            activeId={activeBottomNavForPage(page)}
            onDestination={goShellDestination}
            fromTasks={taskPage === page}
            currentTile={() => currentTileForPage(page, parseRouteHash(window.location.hash)?.hubTab)}
            onTile={openTileFromPage}
            onSwitchHome={shellSites(session, workspace).length > 1 ? () => openShellFromPage("sites") : undefined}
            onSettings={() => navigate("Settings")}
            onDesktopView={() => pickViewMode("desktop")}
            onSignOut={leaveAndSignOut}
          />
          </WhileDrawerClosed>
        )}
    </div>
    </>
  );
}
function CreateForm({
  upload,
  onClose,
  onSave,
  individuals,
  staff,
  sites,
  preferredSiteName,
  plans,
}: {
  upload: boolean;
  onClose: () => void;
  individuals: { id: string; name: string; site: string; siteId?: string; dateOfBirth?: string; profile?: { enrolledOn: string; dmhId?: string } | null }[];
  staff: { id: string; name: string; site: string }[];
  sites: { id: string; name: string }[];
  preferredSiteName: string;
  plans: Plan[];
  onSave: (payload: {
    individualId: string;
    title: string;
    category: Requirement["category"];
    ownerUserId: string;
    source: string;
    sourcePage: number;
    dueOn: string;
    frequency: string;
    file?: File;
    documentKind: DocumentKind;
    documentTitle?: string;
    expiresOn?: string;
    pageCount: number;
  }) => Promise<void>;
}) {
  const [siteName, setSiteName] = useState(() =>
    preferredSiteName && sites.some((row) => row.name === preferredSiteName)
      ? preferredSiteName
      : "",
  );
  const selectedSite = sites.find((row) => row.name === siteName);
  const people = individualsAtSite(individuals, selectedSite);
  const [personId, setPersonId] = useState(people[0]?.id ?? "");
  const person = people.find((row) => row.id === personId) ?? people[0];
  const defaultDueOn = plans.reduce((latest, plan) =>
    person && plan.individualId === person.id && plan.status !== "Archived" && plan.effective > latest
      ? plan.effective
      : latest,
  [centralTodayIso(), person?.profile?.enrolledOn ?? ""].sort().at(-1)!);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState<Requirement["category"]>(
    "PCSP acknowledgments",
  );
  // T785: every upload used to be filed as a PCSP whatever it was. The person says what it is.
  const [documentKind, setDocumentKind] = useState<DocumentKind | "">("");
  const [warning, setWarning] = useState<string | null>(null);
  useEffect(() => {
    setWarning(null);
    if (!file || documentKind !== "pcsp") return;
    let live = true;
    void file.arrayBuffer()
      .then((bytes) => readContentWarning({ kind: documentKind, name: "" }, new Uint8Array(bytes)))
      .then((found) => { if (live) setWarning(found); });
    return () => { live = false; };
  }, [file, documentKind]);
  useEffect(() => {
    if (personId && !people.some((row) => row.id === personId)) {
      setPersonId(people[0]?.id ?? "");
    }
  }, [personId, people]);
  return (
    <Modal
      title={upload ? "Add a document" : "Create a requirement draft"}
      onClose={onClose}
    >
      <p className="form-help">
        {upload
          ? "The PDF is retained as a versioned source document. Describe one requirement for human review. AI extraction is not connected."
          : "Create a traceable draft. A manager must review and approve it before staff can record completion."}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (upload && !file) {
            setError("Choose a PDF document first.");
            return;
          }
          const title = String(f.get("title")).trim();
          const source = upload
            ? `${person?.name ?? ""} · document upload`
            : String(f.get("source"));
          if (!siteName || !person) {
            setError("Choose a program site and an individual.");
            return;
          }
          if (!title || !source.trim()) {
            setError("Enter a requirement title and source reference.");
            return;
          }
          const pageCount = Number(f.get("pages") || 1);
          const sourcePage = Number(f.get("page"));
          if (upload && sourcePage > pageCount) {
            setError("The source page cannot exceed the document’s page count.");
            return;
          }
          setBusy(true);
          try {
            await onSave({
              individualId: person.id,
              title,
              category,
              ownerUserId: String(f.get("owner")),
              source,
              sourcePage,
              dueOn: String(f.get("due")),
              frequency: String(f.get("frequency")),
              file: file ?? undefined,
              documentKind: documentKind || "other",
              documentTitle: String(f.get("documentTitle") ?? "").trim() || undefined,
              expiresOn: String(f.get("expires") ?? "") || undefined,
              pageCount,
            });
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        {upload && (
          <label className="upload-zone">
            <Upload size={25} />
            <strong>{file ? file.name : "Choose a PDF"}</strong>
            <span>Fictional documents only. PDF up to {CHART_DOCUMENT_MAX_LABEL}. The file is stored.</span>
            <input
              aria-label="Choose sample PDF"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) {
                  if (
                    !chosen.name.toLowerCase().endsWith(".pdf") ||
                    chosen.size > CHART_DOCUMENT_MAX_BYTES
                  ) {
                    setError(CHART_DOCUMENT_TOO_LARGE);
                    setFile(null);
                    e.target.value = "";
                  } else {
                    setFile(chosen);
                    setError("");
                  }
                }
              }}
            />
          </label>
        )}
        {upload && (
          <label className="form-label">
            What is this document?
            <select
              value={documentKind}
              onChange={(e) => {
                const kind = e.target.value as DocumentKind;
                setDocumentKind(kind);
                setCategory(kind === "pcsp" ? "PCSP acknowledgments" : "Required forms");
              }}
              required
            >
              <option value="">Choose…</option>
              {FILED_DOCUMENT_KINDS.map((row) => (
                <option key={row.value} value={row.value}>{row.label}</option>
              ))}
            </select>
          </label>
        )}
        {upload && documentKind && documentKind !== "pcsp" && (
          <label className="form-label">
            Document name
            <input name="documentTitle" required maxLength={180} placeholder="e.g. Photo consent" />
          </label>
        )}
        {upload && warning && (
          <>
            <ContentWarning text={warning} />
            <label className="document-content-confirm">
              <input type="checkbox" required /> I checked. This file is the PCSP.
            </label>
          </>
        )}
        <div className="form-two">
          <label className="form-label">
            Program site
            <select
              aria-label="Program site"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              required
            >
              <option value="">Select a site…</option>
              {sites.map((row) => (
                <option key={row.id} value={row.name}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <label className="form-label">
            Individual
            <select
              aria-label="Individual"
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              disabled={!siteName}
              required
            >
              <option value="">{siteName ? "Select…" : "Choose a site first"}</option>
              {people.map((row) => (
                <option key={row.id} value={row.id}>
                  {personLabel(row, people)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="form-label">
          Requirement
          <input
            name="title"
            required
            maxLength={180}
            placeholder="e.g. Acknowledge the updated supervision plan"
          />
        </label>
        <div className="form-two">
          <label className="form-label">
            Category
            <select
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as Requirement["category"])
              }
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="form-label">
            Responsible person
            <select name="owner" key={personId}>
              {staff
                .filter(
                  (s) =>
                    person &&
                    (s.site === person.site || s.site === "Agency-wide"),
                )
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {personLabel(s, staff)}
                  </option>
                ))}
            </select>
          </label>
        </div>
        {!upload && (
          <label className="form-label">
            Source document & version
            <input
              name="source"
              required
              placeholder="e.g. Ellis Hart · PCSP 2026 · v2"
            />
          </label>
        )}
        <div className="form-two">
          <label className="form-label">
            {upload ? "Effective / first due date" : "Due date"}
            <input
              type="date"
              name="due"
              required
              key={person?.id}
              defaultValue={defaultDueOn}
            />
          </label>
          <label className="form-label">
            Frequency
            <select name="frequency">
              <option>On plan update</option>
              <option>Daily</option>
              <option>Weekly</option>
              <option>Monthly</option>
              <option>Annually</option>
              <option>One time</option>
            </select>
          </label>
        </div>
        {upload && (
          <label className="form-label">
            Expiry date (leave blank if it has none)
            <input type="date" name="expires" />
          </label>
        )}
        <div className="form-two">
          <label className="form-label">
            Source page
            <input
              type="number"
              name="page"
              min="1"
              max="9999"
              required
              defaultValue="1"
            />
          </label>
          {upload && (
            <label className="form-label">
              Document page count
              <input
                type="number"
                name="pages"
                min="1"
                max="9999"
                required
                defaultValue="1"
              />
            </label>
          )}
        </div>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <button className="button primary full" type="submit" disabled={busy}>
          <ClipboardCheck size={17} /> Save draft for review
        </button>
      </form>
    </Modal>
  );
}
