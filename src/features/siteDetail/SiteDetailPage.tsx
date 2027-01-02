import { plainText } from "../../data/plainText";
import { housePool } from "../overview/houseCompliance";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { staffAtHouse } from "../../data/individualTransfer";
import SiteTrainingReadiness from "../training/SiteTrainingReadiness";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  CarFront,
  ClipboardCheck,
  Download,
  FileText,
  GraduationCap,
  MapPin,
  Phone,
  Pill,
  Printer,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { Avatar, Badge, Empty, formatDate } from "../../components";
import StatusMixDonut from "../../components/StatusMixDonut";
import QaScoreDonut from "../qa/QaScoreDonut";
import { useData } from "../../data/DataProvider";
import { can, pageVisible } from "../../data/status";
import { canAccessSite, individualsAtSite } from "../../data/dashboard";
import { PLACEMENTS_NOT_IN_ACCESS, canReadPlacements } from "../../data/siteCapacity";
import { canEnterShiftNotes, canReadStaffCertificates } from "../../data/permissions";
import { shiftClockFromFacts, shiftScheduleSummary, type SiteDueItem, type SiteDueItemsResult } from "../../data/dueItems";
import { QA_SECTIONS, type QaAudit } from "../../data/qaAudit";
import {
  SERVICE_TYPE_LABELS,
  normalizeSiteFacts,
  siteReviewGaps,
} from "../../data/siteReview";
import { agencyStateCode, siteHeroAddressLine } from "../../data/siteAddress";
import { SERVICE_LOG_KIND_LABELS } from "../../data/hmChecklist";
import { runPrintable } from "../../data/openFile";
import { monthKeyOf, monthLabel } from "../../data/mileage";
import HouseCardPanel from "../houseCard/HouseCardPanel";
import { useConsentScoreInput } from "../consents/useConsentRegister";
import { consentTalliesFromItems } from "../overview/consentCompliance";
import { supplyAlertDetail } from "../../data/medInventory";
import { canReadStaffTraining, todayIso } from "../../data/chart";
import {
  siteFactRows,
  sortOpenRequirements,
  trainingProgressLine,
} from "./siteDetailCopy";
import type { QaAuditSummary } from "../../data/localApi";
import type {
  HmWeeklyChecklist,
  MedSupplyStatus,
  MileageTripView,
  ServiceLogEntry,
  StaffCertificate,
  StaffTrainingProfile,
} from "../../data/types";
import type { SiteDelegationActivation } from "../../delegation/delegation";
import {
  delegationStatusForActivation,
  delegationStatusLabel,
} from "../../data/delegationStatus";
import {
  isLateShiftNote,
  LATE_SHIFT_NOTE_LABEL,
  type SiteShiftNoteView,
} from "../../data/shiftNotes";
import {
  getSiteDetailTabs,
  canSeeSiteChecklists,
  canSeeSiteDrills,
  type SiteDetailTabId,
} from "./siteTabs";
import {
  individualHighlights,
  MAX_INDIVIDUAL_HIGHLIGHTS,
} from "./individualHighlights";
import { siteOperationalDue } from "./siteOperationalDue";
import { latestSiteQaReviews, siteQaProgress } from "./siteQaSummary";
import SiteDrillsSchedule from "./SiteDrillsSchedule";
import { leavePage } from "../../navigation/leaveGuard";
import GerTab from "../ger/GerTab";
import SiteQaReview from "../qa/SiteQaReview";
import SiteCoverageBoard from "../coverage/SiteCoverageBoard";
import SiteMonthlyChecks from "../SiteMonthlyChecks";
import InsightChip from "../dashboards/InsightChip";
import {
  individualWorkItems,
  itemsBySubject,
  personInsight,
  siteDueWorkItems,
} from "../dashboards/workItems";
import HouseDetailPanel, { HouseCheckTiles } from "./HouseDetailPanel";
import type { HouseCheckKind, HouseDetail } from "./houseChecks";
import { useHouseChecks } from "./useHouseChecks";
import { personLabel } from "../../components/personLabel";
import "./siteDetail.css";
import { useScoreSet } from "../scores/useScoreSet";
import { ScoreCardRow } from "../scores/ScoreCards";
import HowScoredLink from "../scoresGuide/HowScoredLink";
import type { ChartPerson } from "../../navigation/routes";

interface SiteDetailPageProps {
  siteId: string;
  onBack: () => void;
  /** The tab to open on; defaults to Overview. */
  initialTab?: SiteDetailTabId;
  /** Back button text; defaults to "Back to sites". */
  backLabel?: string;
  onOpenIndividual: (person: ChartPerson) => void;
  /** Open the matching full page so site tabs stay a summary, not a gutted copy. */
  onOpenPage?: (page: string) => void;
  onOpenControlledCounts?: (siteId: string) => void;
  /** Open the Report Library scoped to this home. */
  onOpenReports?: (siteId: string) => void;
}

/** Defensive read of the finalized score snapshot (shape owned by the audit workflow). */
export function auditScoreDisplay(scoreJson: unknown): string | null {
  if (typeof scoreJson === "number" && Number.isFinite(scoreJson)) {
    return `${Math.round(scoreJson)}%`;
  }
  if (scoreJson && typeof scoreJson === "object") {
    const o = scoreJson as Record<string, unknown>;
    for (const key of ["overall", "overallScore", "percent", "score"]) {
      const v = o[key];
      if (typeof v === "number" && Number.isFinite(v)) return `${Math.round(v)}%`;
    }
  }
  return null;
}

export function auditPeriodLabel(
  audit: QaAuditSummary | { quarter: number; year: number },
): string {
  return `Q${audit.quarter} ${audit.year}`;
}

const DUE_ITEM_MANAGER_ROLES = [
  "administrator",
  "house_manager",
  "program_manager",
];

/**
 * CTA copy for a due-item row (#75/#76). Meds always land on the MAR. A Shift
 * note offers "Add note" only when the current user is the needed writer or a
 * manager covering — otherwise "View chart" (an HM never fakes another staff's
 * note as themselves).
 */
export function dueItemCtaLabel(
  item: SiteDueItem,
  userId: string,
  roleKey: string,
): string {
  if (item.kind === "medication") return "Open MAR";
  if (item.kind === "controlled_count") return "Open count";
  const canAuthor =
    canEnterShiftNotes(roleKey) &&
    (item.shift?.staffUserId === userId ||
      DUE_ITEM_MANAGER_ROLES.includes(roleKey));
  return canAuthor ? "Add note" : "View chart";
}

const TAB_ICONS: Record<SiteDetailTabId, typeof Building2> = {
  overview: Building2,
  individuals: User,
  audits: ClipboardCheck,
  checklists: ClipboardCheck,
  training: GraduationCap,
  medications: Pill,
  mileage: CarFront,
  housecard: Wallet,
  shiftnotes: FileText,
  reporting: FileText,
  staff: Users,
};

/** The summary tiles at the top of the page. */
type HeroTile = "open" | "individuals" | "consents" | "staff" | "due" | "review" | "qa";

interface TrainingRow {
  userId: string;
  name: string;
  role: string;
  profile: StaffTrainingProfile | null;
  /** null = their certificates did not load; empty too when they are not the viewer's to read. */
  expiringCerts: StaffCertificate[] | null;
  failed: boolean;
}

export default function SiteDetailPage({
  siteId,
  onBack,
  initialTab = "overview",
  backLabel = "Back to sites",
  onOpenIndividual,
  onOpenPage,
  onOpenControlledCounts,
  onOpenReports,
}: SiteDetailPageProps) {
  const { api, session, workspace } = useData();
  // Consent currency counts in this house's score (founder decision,
  // 2026-11-02): scored consent items join the site's requirement pool.
  const consentScore = useConsentScoreInput(workspace?.sites ?? []);
  const tabs = useMemo(() => getSiteDetailTabs(session), [session]);
  const [tab, setTab] = useState<SiteDetailTabId>(initialTab);
  // T663: opened for one tab, so bring the tabs up; they sit below the
  // home's summary. Next frame, after the page change's own scroll to top.
  const showStartTab = useCallback(
    (strip: HTMLDivElement | null) => {
      if (!strip || initialTab === "overview") return;
      requestAnimationFrame(() => strip.scrollIntoView({ block: "start" }));
    },
    [initialTab],
  );
  const [month, setMonth] = useState(() => monthKeyOf(todayIso()));
  // Issue #94: month filters for the rebuilt Checklists tab.
  const [checklistMonth, setChecklistMonth] = useState<string | "all">("all");
  const [serviceLogMonth, setServiceLogMonth] = useState<string | "all">("all");
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [exportError, setExportError] = useState("");

  const [qaReviews, setQaReviews] = useState<QaAudit[] | null>(null);
  const [qaError, setQaError] = useState(false);
  const [qaProgress, setQaProgress] = useState("");
  const [qaVersion, setQaVersion] = useState(0);
  // Two compliance scores + the QA grade (founder spec, 2026-12-07): the
  // shared score model for this one house. qaVersion re-reads the QA
  // audit after a score or dispute decision, so the grade updates here.
  const siteScoreIds = useMemo(() => [siteId], [siteId]);
  const scoreSet = useScoreSet(siteScoreIds, qaVersion);
  const [overviewError, setOverviewError] = useState("");
  const [checklists, setChecklists] = useState<HmWeeklyChecklist[] | null>(null);
  const [delegations, setDelegations] = useState<SiteDelegationActivation[] | null>(null);
  const [trainingRows, setTrainingRows] = useState<TrainingRow[] | null>(null);
  const [trainingNotice, setTrainingNotice] = useState("");
  const [trainingReload, setTrainingReload] = useState(0);
  const [medStatus, setMedStatus] = useState<MedSupplyStatus | null>(null);
  const [trips, setTrips] = useState<MileageTripView[] | null>(null);
  const [siteNotes, setSiteNotes] = useState<SiteShiftNoteView[] | null>(null);
  const [dueItemsError, setDueItemsError] = useState("");
  const [dueItems, setDueItems] = useState<SiteDueItemsResult | null>(null);
  const [loading, setLoading] = useState<Partial<Record<SiteDetailTabId, boolean>>>({});
  const [tabError, setTabError] = useState<Partial<Record<SiteDetailTabId, string>>>({});

  const site = workspace?.sites.find((s) => s.id === siteId) ?? null;
  const siteName = site?.name ?? "";
  const siteAddressLine = site
    ? siteHeroAddressLine({
        name: site.name,
        address: site.address,
        city: site.city,
        zip: site.zip,
        stateCode: agencyStateCode(null, session?.agencyCode),
      })
    : "";
  const siteIndividuals = useMemo(
    () => individualsAtSite(workspace?.individuals ?? [], site),
    [workspace, site],
  );
  // T179: without Individual-record access the list is empty because it
  // cannot be read, not because nobody is placed — say so.
  const placementsReadable = canReadPlacements(session);
  /** Issue #78: "Site facts" keeps only actionable facts (Water is dropped). */
  const factRows = useMemo(() => {
    if (!site) return [];
    return siteFactRows({
      program: SERVICE_TYPE_LABELS[site.serviceType] ?? site.serviceType ?? "—",
      manager: site.manager || "—",
      location: `${
        siteAddressLine ||
        site.address ||
        [site.city, site.county, site.zip].filter(Boolean).join(", ") ||
        "—"
      }${site.county ? ` · ${site.county} County` : ""}`,
      staffing: `${site.staffed24h ? "Staffed 24 hours" : "Not staffed 24 hours"}${site.overnightSleepStaff ? " · overnight sleep staff" : ""}`,
      shifts: shiftScheduleSummary(shiftClockFromFacts(site)),
      water: site.wellWater
        ? `Well water${site.lastWaterTestOn ? ` · last tested ${formatDate(site.lastWaterTestOn)}` : ""}`
        : "Municipal water",
      contact:
        site.contactName || site.contactPhone
          ? [site.contactName, site.contactPhone].filter(Boolean).join(" · ")
          : null,
    });
  }, [site, siteAddressLine]);
  const siteStaff = useMemo(
    // T773: the rule the chart and the signature sheet use, so all three agree.
    () => staffAtHouse(workspace?.staff ?? [], siteId, workspace?.houseStaffIds),
    [workspace, siteId],
  );
  const openRequirements = useMemo(
    () => [
      ...(workspace?.requirements ?? []).filter(
        (r) => r.site === siteName && r.status !== "Compliant",
      ),
      ...(consentScore.kind === "ready"
        ? consentScore.items.filter(
            (r) => r.site === siteName && r.status !== "Compliant",
          )
        : []),
    ],
    [workspace, siteName, consentScore],
  );
  const siteDrills = useMemo(
    () =>
      (workspace?.monthly?.drills ?? [])
        .filter((d) => d.siteId === siteId)
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")),
    [workspace, siteId],
  );

  // DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31): a DSP's assigned
  // homes are their membership home plus any home an ACTIVE staff
  // assignment places them at (workspace.assignmentSiteIds) — the
  // detail page must open for those homes, not just the membership
  // home canAccessSite knows. Other roles keep the existing gate.
  const hasAccess =
    !!session &&
    !!site &&
    !!workspace &&
    (canAccessSite(session, siteId) ||
      (session.roleKey === "dsp" && workspace.assignmentSiteIds.includes(siteId)));
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? "overview";
  // Issue #98: the tile that is open. Kept by name, so what it shows follows the page's own refresh.
  const [openTile, setOpenTile] = useState<HeroTile | HouseCheckKind | null>(null);
  const { checks, again: readChecksAgain } = useHouseChecks(siteScoreIds, { enabled: hasAccess });
  const houseTiles = hasAccess ? checks.get(siteId) ?? [] : [];

  const readsCertificates = !!session && canReadStaffCertificates(session);
  const readsTraining = !!session && canReadStaffTraining(session);
  const loadTab = useCallback(
    async (tabId: SiteDetailTabId, monthKey: string) => {
      if (!hasAccess) return;
      setLoading((prev) => ({ ...prev, [tabId]: true }));
      setTabError((prev) => ({ ...prev, [tabId]: undefined }));
      try {
        if (tabId === "training") {
          if (delegations === null) {
            setDelegations(await api.listSiteDelegationActivations({ siteId }));
          }
          if (trainingRows === null) {
            const rows: TrainingRow[] = await Promise.all(
              // Someone who reads only their own training asks for no one else's.
              siteStaff.filter((member) => readsTraining || member.id === session?.userId).map(async (member) => {
                try {
                  // F-723-2: certificates have a narrower read rule than training
                  // records, so they are asked for only when the viewer may read
                  // them, and losing them never loses the training record.
                  const [profile, certs] = await Promise.all([
                    api.getStaffTrainingProfile(member.id),
                    readsCertificates || member.id === session?.userId
                      ? api.listCertificates(member.id).catch(() => null)
                      : [],
                  ]);
                  const expiring = certs && certs
                    .filter((c) => {
                      const days = Math.round(
                        (new Date(c.expiresOn).getTime() - Date.now()) / 86400000,
                      );
                      return days <= 60;
                    })
                    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
                  return {
                    userId: member.id,
                    name: member.name,
                    role: member.role,
                    profile,
                    expiringCerts: expiring,
                    failed: false,
                  };
                } catch {
                  return {
                    userId: member.id,
                    name: member.name,
                    role: member.role,
                    profile: null,
                    expiringCerts: [],
                    failed: true,
                  };
                }
              }),
            );
            setTrainingRows(rows);
          }
        }
        if (tabId === "medications" && medStatus === null) {
          setMedStatus(await api.getMedicationSupplyStatus(siteId));
        }
        if (tabId === "mileage") {
          setTrips(await api.listMileageTrips(siteId, monthKey));
        }
        if (tabId === "shiftnotes" && siteNotes === null) {
          setSiteNotes(await api.getSiteShiftNotes(siteId));
        }
      } catch (err) {
        setTabError((prev) => ({
          ...prev,
          [tabId]: err instanceof Error ? err.message : "Could not load this section.",
        }));
      } finally {
        setLoading((prev) => ({ ...prev, [tabId]: false }));
      }
    },
    [
      api,
      hasAccess,
      session,
      readsCertificates,
      readsTraining,
      siteId,
      siteStaff,
      delegations,
      siteNotes,
      medStatus,
      trainingRows,
    ],
  );

  const showSafety = canSeeSiteChecklists(session);
  const showQa = !!session && (
    can(session, "audit.read") || can(session, "qa.audit") || can(session, "audit.export")
  );
  useEffect(() => {
    if (!hasAccess) return;
    let current = true;
    setDueItems(null);
    setDueItemsError("");
    setOverviewError("");
    setChecklists(null);
    setTabError((prev) => ({ ...prev, checklists: undefined }));
    void api.getSiteDueItems(siteId).then(
      (result) => { if (current) setDueItems(result); },
      () => { if (current) setDueItemsError("Shift note and medication due items are unavailable."); },
    );
    if (showSafety) {
      void api.listWeeklyChecklists({ siteId }).then(
        (rows) => { if (current) setChecklists(rows); },
        () => {
          if (!current) return;
          setChecklists([]);
          setOverviewError("Weekly checklist status is unavailable.");
          setTabError((prev) => ({ ...prev, checklists: "Could not load weekly checklists." }));
        },
      );
    }
    return () => { current = false; };
  }, [api, hasAccess, showSafety, siteId, workspace]);

  useEffect(() => {
    setQaReviews(null);
    setQaError(false);
    setQaProgress("");
    if (!hasAccess || !showQa) return;
    let current = true;
    void api.getQaSiteHistory(siteId, true).then(
      (rows) => {
        if (!current) return;
        setQaReviews(rows);
        const { open } = latestSiteQaReviews(rows);
        if (open?.status === "in_progress") {
          void api.getQaAuditItems(open.id).then(
            (items) => { if (current) setQaProgress(siteQaProgress(items)); },
            () => { if (current) setQaProgress("In progress · Progress unavailable"); },
          );
        }
      },
      () => { if (current) setQaError(true); },
    );
    return () => { current = false; };
  }, [api, hasAccess, showQa, siteId, workspace, qaVersion]);

  useEffect(() => {
    if (trainingReload > 0) void loadTab("training", month);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trainingReload]);

  useEffect(() => {
    if (hasAccess && activeTab !== "overview" && activeTab !== "checklists") void loadTab(activeTab, month);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, hasAccess, siteId]);

  useEffect(() => {
    if (activeTab === "mileage" && hasAccess) void loadTab("mileage", month);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  if (!site || !workspace || !session || !hasAccess) {
    return (
      <div>
        <button type="button" className="button" onClick={onBack}>
          <ArrowLeft size={16} /> {backLabel}
        </button>
        <Empty
          title="Site not available"
          text="You don't have access to this program site, or it no longer exists."
        />
      </div>
    );
  }

  const { open: openQa, finalized: latestQa } = latestSiteQaReviews(showQa ? qaReviews ?? [] : []);
  const operationalDue = siteOperationalDue({
    siteId,
    today: todayIso(),
    now: new Date(),
    monthly: workspace.monthly,
    deadlines: workspace.monthlyDue,
    checklists: checklists ?? [],
    audits: showQa ? qaReviews ?? [] : [],
    showSafety,
    showDrills: canSeeSiteDrills(session),
  });
  const dueCount = operationalDue.length + (dueItems?.items.length ?? 0);
  const loadingDue = (!dueItems && !dueItemsError) || (showSafety && checklists === null) || (showQa && qaReviews === null && !qaError);
  const latestQaScore = latestQa?.score ?? null;
  const latestQaPct = latestQaScore?.pct;
  const heroQaStatus = openQa
    ? openQa.status === "in_progress" ? qaProgress || "In progress" : "Draft"
    : latestQaPct ?? (qaError ? "Unavailable" : qaReviews ? "None" : "Loading…");
  // T43: the hero sits above every tab, so it is the house's one score on
  // this page. It reads the shared house pool (housePool) — the same one
  // the Overview house donuts and site cards read — so the number and its
  // basis match theirs. While consents load, it shows a loading state.
  const { items: siteRequirements, population: sitePopulation } = housePool(
    siteName,
    workspace.requirements ?? [],
    consentScore,
  );
  const consentUnknown = !sitePopulation.final;
  const siteConsentTallies = consentTalliesFromItems(siteRequirements);
  // Hero insight indicators (founder redesign, 2026-12-07): one chip per
  // Individual — overdue / due soon / on track — read from the SAME pool
  // the house score reads (requirements + scored consents) plus the
  // chart's clinical renewals, open appointments and delegations. While
  // consents are still loading the chips say "Checking", never a verdict.
  const heroWork = consentUnknown
    ? null
    : itemsBySubject(
        [
          ...individualWorkItems({
            people: siteIndividuals,
            sites: [site],
            requirements: siteRequirements,
            planStacks: workspace.planStacks,
            today: todayIso(),
          }),
          // An open controlled count discrepancy flags the person it names.
          ...siteDueWorkItems(
            site,
            { items: (dueItems?.items ?? []).filter((item) => item.kind === "controlled_count" && item.individualId) },
            siteIndividuals,
          ),
        ],
      );
  const heroInsights = heroWork
    ? new Map(siteIndividuals.map((p) => [p.id, personInsight(heroWork.get(p.id) ?? [])] as const))
    : null;
  const heroTally = heroInsights
    ? [...heroInsights.values()].reduce(
        (t, i) => ({ ...t, [i.tone]: t[i.tone] + 1 }),
        { overdue: 0, dueSoon: 0, onTrack: 0 },
      )
    : null;
  // The same monthly site-review status the Overview site card summarizes as
  // "Review in place / Review open", carried here inside the home itself.
  const reviewGaps = siteReviewGaps(
    workspace.siteReviews.find((row) => row.siteId === site.id),
    normalizeSiteFacts(site),
    todayIso(),
  );
  const reviewInPlace = reviewGaps.length === 0;

  const requirementRow = (item: (typeof openRequirements)[number]) => ({
    id: item.id,
    title: item.title,
    detail: [item.person, item.due ? `due ${formatDate(item.due)}` : ""].filter(Boolean).join(" · "),
    status: item.status,
  });
  const heroDetails: Record<HeroTile, () => HouseDetail> = {
    open: () => ({
      title: "Open requirements",
      rows: sortOpenRequirements(openRequirements).map(requirementRow),
      note: consentUnknown ? "Consents are not in this list yet." : undefined,
      empty: consentUnknown ? "No other requirement is open." : "Every requirement at this house is current.",
    }),
    individuals: () => ({
      title: "Individuals at this house",
      rows: siteIndividuals.map((p) => ({ id: p.id, title: personLabel(p, siteIndividuals), individualId: p.id })),
      empty: placementsReadable ? "No one is placed at this home yet." : `${PLACEMENTS_NOT_IN_ACCESS}.`,
      tab: "individuals",
    }),
    consents: () => ({
      title: "Consents not current",
      rows: consentScore.kind === "ready"
        ? consentScore.items.filter((r) => r.site === siteName && r.status !== "Compliant").map(requirementRow)
        : [],
      empty: "Every consent at this house is current.",
    }),
    staff: () => ({
      title: "Staff at this house",
      rows: siteStaff.map((member) => ({ id: member.id, title: personLabel(member, siteStaff, ["role"]), detail: member.role })),
      empty: "No staff are assigned to this house.",
      tab: "staff",
    }),
    due: () => ({
      title: "Due items",
      note: [dueItemsError, overviewError, qaError ? "QA review status is unavailable." : "", loadingDue ? "Still loading." : ""].filter(Boolean).join(" ") || undefined,
      rows: [
        ...operationalDue.map((item) => ({ id: item.id, title: item.title, detail: item.detail, status: item.overdue ? "Overdue" : "Open" })),
        ...(dueItems?.items ?? []).map((item) => ({
          id: item.id,
          title: plainText(item.title),
          detail: [item.line2, item.line3].filter(Boolean).map((line) => plainText(line)).join(" · "),
          status: item.severity === "overdue" ? "Needs attention" : "Due soon",
        })),
      ],
      empty: loadingDue || dueItemsError || overviewError || qaError ? "The list is not complete yet." : "Nothing is due at this house.",
      tab: "overview",
    }),
    review: () => ({
      title: "Site review",
      rows: reviewGaps.map((gap, index) => ({ id: String(index), title: gap, status: "Open" })),
      empty: "The site review is in place.",
    }),
    qa: () => ({
      title: latestQa ? `QA score · ${auditPeriodLabel(latestQa)}` : "QA review",
      note: [
        latestQaPct != null ? `${latestQaPct}% overall` : "",
        latestQaScore?.criticalFails.length ? `${latestQaScore.criticalFails.length} critical failed` : "",
        openQa ? `${auditPeriodLabel(openQa)} review: ${heroQaStatus}` : "",
      ].filter(Boolean).join(" · ") || undefined,
      rows: latestQaScore
        ? QA_SECTIONS.flatMap((section) => {
            const pct = latestQaScore.sections[section.id]?.pct;
            return pct == null ? [] : [{ id: section.id, title: section.title, detail: `${pct}%` }];
          })
        : [],
      empty: qaError ? "The QA review could not be loaded." : qaReviews ? "No finished QA review for this house yet." : "Still loading.",
      tab: "audits",
    }),
  };
  const openCheck = houseTiles.find((check) => check.kind === openTile);
  const openDetail = openCheck ?? (openTile && openTile in heroDetails ? heroDetails[openTile as HeroTile]() : null);

  const selectTab = (id: SiteDetailTabId) => {
    // A half-written event report goes with its tab.
    leavePage(() => {
      setTab(id);
      document
        .getElementById(`sited-tab-${id}`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  const serviceLogs: Array<ServiceLogEntry & { weekOf: string }> = (checklists ?? [])
    .flatMap((c) => c.serviceLogs.map((log) => ({ ...log, weekOf: c.weekOf })))
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  // Issue #94: month filters for HM checklists and service logs.
  const checklistMonths = useMemo(
    () =>
      [...new Set((checklists ?? []).map((c) => c.weekOf.slice(0, 7)))].sort().reverse(),
    [checklists],
  );
  const serviceLogMonths = useMemo(
    () => [...new Set(serviceLogs.map((l) => l.weekOf.slice(0, 7)))].sort().reverse(),
    [serviceLogs],
  );
  const filteredChecklists = useMemo(
    () =>
      (checklists ?? []).filter(
        (c) => checklistMonth === "all" || c.weekOf.slice(0, 7) === checklistMonth,
      ),
    [checklists, checklistMonth],
  );
  const filteredServiceLogs = useMemo(
    () =>
      serviceLogs.filter(
        (l) => serviceLogMonth === "all" || l.weekOf.slice(0, 7) === serviceLogMonth,
      ),
    [serviceLogs, serviceLogMonth],
  );

  async function exportTabSection(
    kind: "checklists" | "serviceLogs",
    mode: "download" | "print",
    monthKey: string | "all",
  ) {
    const key = `${kind}:${mode}`;
    setExportBusy(key);
    setExportError("");
    try {
      const scope = { siteId, monthKey: monthKey === "all" ? null : monthKey };
      await runPrintable(mode, () =>
        kind === "checklists" ? api.downloadHmChecklists(scope) : api.downloadServiceLogs(scope));
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Could not prepare the document.",
      );
    } finally {
      setExportBusy(null);
    }
  }

  if (!site) {
    return (
      <div className="site-detail">
        <button type="button" className="text-button site-back" onClick={onBack}>
          <ArrowLeft size={16} /> {backLabel}
        </button>
        <p>That site is not in this workspace.</p>
      </div>
    );
  }

  return (
    <div className="site-detail">
      <button type="button" className="text-button site-back" onClick={onBack}>
        <ArrowLeft size={16} /> {backLabel}
      </button>

      <header className="panel site-hero">
        <div className="site-hero-top">
          <div className="site-detail-title">
            <h1>{site.name}</h1>
            <p className="site-hero-address">
              {siteAddressLine ? (
                <>
                  <MapPin size={14} />
                  <span className="site-hero-address-text">{siteAddressLine}</span>
                </>
              ) : null}
              <span className="program-tag">{site.program}</span>
            </p>
            {site.sitePhone && (
              <p className="site-hero-phone">
                <Phone size={14} /> {site.sitePhone}
              </p>
            )}
          </div>
          <Badge
            status={
              openRequirements.length || dueCount
                ? "Needs attention"
                : dueItemsError || overviewError || qaError
                  ? "Unavailable"
                  : loadingDue
                    ? "Loading"
                : sitePopulation.status
            }
          />
        </div>
        <p>{sitePopulation.explanation}</p>
        <div className="site-hero-dash">
          <StatusMixDonut
            items={siteRequirements}
            includesConsents={sitePopulation.includesConsents}
            pending={sitePopulation.final ? undefined : sitePopulation.status}
            center={sitePopulation.assessed ? { value: `${sitePopulation.score}%`, label: "current" } : undefined}
          />
          <div className="site-hero-scores site-hero-kpis" aria-label={`${site.name} status`}>
            <div className="site-hero-score" aria-busy={sitePopulation.load === "loading"}>
              <strong>
                {sitePopulation.assessed ? (
                  <>
                    {sitePopulation.score}
                    <small>%</small>
                  </>
                ) : (
                  sitePopulation.scoreText
                )}
              </strong>
              <span>{sitePopulation.final ? sitePopulation.scopeName : "Compliance score"}</span>
              <div className="progress-track" aria-hidden="true">
                <span
                  style={{
                    width: `${sitePopulation.assessed ? sitePopulation.score : 0}%`,
                  }}
                />
              </div>
              {sitePopulation.basis && (
                <p className="stack-help">{sitePopulation.basis}</p>
              )}
              <HowScoredLink section="house" />
              <button type="button" className="button" onClick={() => setOpenTile("open")}>See what is open</button>
            </div>
            <button type="button" className="site-hero-stat" onClick={() => setOpenTile("individuals")}>
              <strong>{placementsReadable ? siteIndividuals.length : "Not in your access"}</strong>
              <span>Individuals</span>
            </button>
            {siteConsentTallies.total > 0 && (
              <button type="button" className="site-hero-stat" onClick={() => setOpenTile("consents")}>
                <strong>
                  {siteConsentTallies.current} of {siteConsentTallies.total}
                </strong>
                <span>Consents current</span>
              </button>
            )}
            <button type="button" className="site-hero-stat" onClick={() => setOpenTile("staff")}>
              <strong>{siteStaff.length}</strong>
              <span>Staff</span>
            </button>
            <button type="button" className="site-hero-stat" onClick={() => setOpenTile("open")}>
              <strong>{consentUnknown ? sitePopulation.scoreText : openRequirements.length}</strong>
              <span>Open</span>
            </button>
            <button type="button" className="site-hero-stat" onClick={() => setOpenTile("due")}>
              <strong>{dueCount || (loadingDue ? "Loading…" : dueItemsError || overviewError || qaError ? "Unavailable" : 0)}</strong>
              <span>Due items</span>
            </button>
            <button type="button" className="site-hero-stat" onClick={() => setOpenTile("review")}>
              <strong>{reviewInPlace ? "In place" : "Open"}</strong>
              <span>Site review</span>
            </button>
            {showQa && (
              <button type="button" className="site-hero-stat" onClick={() => setOpenTile("qa")}>
                <strong>{heroQaStatus}</strong>
                <span>{openQa ? `QA review · ${auditPeriodLabel(openQa)}` : latestQa ? `QA score · ${auditPeriodLabel(latestQa)}` : "QA review"}</span>
              </button>
            )}
          </div>
        </div>
        {siteIndividuals.length > 0 && (
          <p className="site-hero-people-summary" aria-live="polite">
            {heroTally
              ? `${heroTally.overdue} overdue · ${heroTally.dueSoon} due soon · ${heroTally.onTrack} on track`
              : "Checking each Individual's items…"}
          </p>
        )}
        <div className="site-hero-people" aria-label="Individuals in this house">
          {siteIndividuals.length === 0 ? (
            <p className="site-hero-empty">
              {placementsReadable ? "No one is placed at this home yet." : `${PLACEMENTS_NOT_IN_ACCESS}.`}
            </p>
          ) : (
            siteIndividuals.map((p) => {
              const insight = heroInsights?.get(p.id) ?? null;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="site-hero-person"
                  onClick={() => onOpenIndividual({ individualId: p.id })}
                  aria-label={`${p.name}: ${
                    insight
                      ? insight.tone === "overdue"
                        ? `${insight.overdue} overdue`
                        : insight.tone === "dueSoon"
                          ? `${insight.dueSoon} due soon`
                          : "on track"
                      : "checking"
                  }. Open chart`}
                >
                  <Avatar name={p.name} color={p.color} src={p.photoUrl} />
                  <span>{p.name.split(" ")[0]}</span>
                  <InsightChip insight={insight} />
                </button>
              );
            })
          )}
        </div>
      </header>
      {houseTiles.length > 0 && (
        <section className="panel" aria-labelledby="house-checks-heading">
          <h2 id="house-checks-heading">House checks</h2>
          <p className="cell-sub">Open any check to see what is missing or due.</p>
          <HouseCheckTiles checks={houseTiles} houseName={site.name} onOpen={(check) => setOpenTile(check.kind)} />
        </section>
      )}
      {openDetail && (
        <HouseDetailPanel
          detail={openDetail}
          houseName={site.name}
          failed={openCheck?.status === "Unavailable"}
          onAgain={readChecksAgain}
          onClose={() => setOpenTile(null)}
          onOpenIndividual={onOpenIndividual}
          onOpenTab={openDetail.tab && tabs.some((t) => t.id === openDetail.tab)
            ? () => {
                setOpenTile(null);
                selectTab(openDetail.tab!);
                document.getElementById(`sited-tab-${openDetail.tab}`)?.scrollIntoView({ block: "start" });
              }
            : undefined}
        />
      )}
      {scoreSet && (
        <section className="panel site-scores" aria-label={`${site.name} compliance scores`}>
          <div className="panel-heading">
            <div>
              <h2>Compliance scores</h2>
              <p className="cell-sub">
                Agency expectations, what a DMH surveyor checks, and the latest QA audit grade for this house.
              </p>
            </div>
          </div>
          <ScoreCardRow set={scoreSet} filter={{ siteIds: [siteId] }} />
        </section>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => selectTab(value as SiteDetailTabId)}
      >
      <div className="site-detail-tabstrip" ref={showStartTab}>
      <TabsList
        className="tabs site-detail-tabs"
        aria-label={`${site.name} sections`}
      >
        {tabs.map((t) => {
          const Icon = TAB_ICONS[t.id];
          return (
            <TabsTab
              key={t.id}
              id={`sited-tab-${t.id}`}
              value={t.id}
              className={({ selected }) => (selected ? "selected" : "")}
            >
              <Icon className="site-tab-icon" size={15} aria-hidden="true" /> {t.label}
            </TabsTab>
          );
        })}
      </TabsList>
      </div>

      {tabs.map((t) => (
        <TabsPanel
          key={t.id}
          id={`sited-panel-${t.id}`}
          value={t.id}
          className="site-detail-panel"
        >
          {t.id === activeTab && (
            <>
        {tabError[activeTab] && (
          <div className="panel site-detail-error" role="alert">
            {tabError[activeTab]}
          </div>
        )}
        {loading[activeTab] && (
          <div className="panel">
            <p className="muted">Loading…</p>
          </div>
        )}

        {activeTab === "overview" && !loading.overview && (
          <>

            <div className="panel">
              <div className="panel-heading">
                <h2>Due items</h2>
                {dueCount > 0 && <span className="muted">{dueCount} open</span>}
              </div>
              {dueItems &&
                dueItems.basedOnAssignedStaff &&
                dueItems.shiftNoteCount > 0 && (
                  // T558: say plainly why staff are named when no schedule exists.
                  <p className="site-detail-note due-items-no-shifts">
                    No one is on the schedule at this home yet, so these Shift notes
                    are asked of the staff assigned here.
                  </p>
                )}
              {/* T558: a day nobody is scheduled names no one as owing notes. */}
              {dueItems?.noShiftsScheduled && !loadingDue && (
                <p className="site-detail-note due-items-no-shifts">
                  No one is scheduled at this home today, so no Shift notes are owed.
                  Add today&rsquo;s shifts in Scheduling to set who writes them.
                </p>
              )}
              {dueItemsError && <p role="alert">{dueItemsError}</p>}
              {dueItems?.controlledCountUnavailable && (
                <p role="alert">Controlled medication count status is unavailable.</p>
              )}
              {overviewError && <p role="alert">{overviewError}</p>}
              {qaError && <p role="alert">QA review status is unavailable.</p>}
              {loadingDue && <p role="status">Loading due items…</p>}
              {!loadingDue && !dueItemsError && !overviewError && !qaError && !dueItems?.controlledCountUnavailable && dueCount === 0 && (
                <p className="muted due-items-empty">No open due items.</p>
              )}
              {dueCount > 0 && (
                <ul className="record-list">
                  {operationalDue.map((item) => (
                    <li key={item.id} className="record-row due-item-row">
                      <div className="due-item-body">
                        <strong>{item.title}</strong>
                        <p className="muted">{item.detail}</p>
                      </div>
                      <div className="due-item-cta">
                        <Badge status={item.overdue ? "Overdue" : "Open"} />
                        <button type="button" className="button" onClick={() => selectTab(item.tab)}>
                          {item.tab === "audits" ? "Open QA Review" : "Open Checklists"}
                        </button>
                      </div>
                    </li>
                  ))}
                  {dueItems?.items.map((item) => (
                    <li key={item.id} className="record-row due-item-row">
                      <div className="due-item-body">
                        <strong>{plainText(item.title)}</strong>
                        <span className="muted"> · {plainText(item.line2)}</span>
                        <p className="muted due-item-line3">{plainText(item.line3)}</p>
                        {item.reason && (
                          <p className="muted due-item-why">{item.reason}</p>
                        )}
                      </div>
                      <div className="due-item-cta">
                        <Badge
                          status={
                            item.severity === "overdue" ? "Needs attention" : "Due soon"
                          }
                        />
                        <button
                          type="button"
                          className="button"
                          onClick={() =>
                            item.kind === "controlled_count"
                              ? onOpenControlledCounts?.(site.id)
                              : onOpenIndividual(item)
                          }
                        >
                          {dueItemCtaLabel(item, session.userId, session.roleKey)}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {onOpenReports && pageVisible(session, "Report Library") && (
              <div className="panel">
                <div className="panel-heading">
                  <h2>Reports</h2>
                </div>
                <p className="muted site-detail-note">
                  Every printable report for this home — checklists, drills,
                  mileage, QA audits, and Individual records — lives in the
                  Report Library.
                </p>
                <div className="site-panel-actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => onOpenReports(siteId)}
                  >
                    Open reports for this home
                  </button>
                </div>
              </div>
            )}
            {openRequirements.length > 0 && (
              <div className="panel">
                <h2>Needs attention</h2>
                <ul className="record-list">
                  {sortOpenRequirements(openRequirements)
                    .slice(0, 8)
                    .map((item) => (
                      <li key={item.id} className="record-row">
                        <div>
                          <strong>{item.title}</strong>
                          <span className="muted">
                            {" "}
                            · {item.person}
                            {item.due ? ` · due ${formatDate(item.due)}` : ""}
                          </span>
                        </div>
                        <Badge status={item.status} />
                      </li>
                    ))}
                </ul>
                {openRequirements.length > 8 && (
                  <p className="muted site-detail-note">
                    {openRequirements.length - 8} more open item
                    {openRequirements.length - 8 === 1 ? "" : "s"}.
                  </p>
                )}
                {onOpenPage && pageVisible(session, "Requirements") && (
                  <div className="site-panel-actions">
                    <button
                      type="button"
                      className="button"
                      onClick={() => onOpenPage("Requirements")}
                    >
                      Open requirements
                    </button>
                  </div>
                )}
              </div>
            )}
            {latestQaPct != null && (
              <div className="panel qa-review-badge">
                <h2>QA Review score</h2>
                <HowScoredLink section="qa-audit" />
                <p className="site-detail-note">{latestQa ? auditPeriodLabel(latestQa) : "Latest review"}</p>
                {latestQaScore && <QaScoreDonut score={latestQaScore} label="QA Review score" />}
                {latestQaScore && (
                  <ul className="qa-badge-sections">
                    {QA_SECTIONS.map((s) => {
                      const sec = latestQaScore.sections[s.id];
                      if (!sec || sec.pct === null) return null;
                      return (
                        <li key={s.id}>
                          <span>{s.title}</span>
                          <strong>{sec.pct}%</strong>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {latestQaScore && latestQaScore.criticalFails.length > 0 && (
                  <p className="qa-badge-critical site-detail-note">
                    {latestQaScore.criticalFails.length} critical item
                    {latestQaScore.criticalFails.length === 1 ? "" : "s"} failed
                  </p>
                )}
              </div>
            )}
            {/* Craft #78: Individual cards sit BELOW "Needs attention" and
                ABOVE "Site facts" — the day-to-day staff scan comes before
                static utility facts. */}
            {siteIndividuals.length > 0 && (
              <div className="panel">
                <h2>Individual highlights</h2>
                <p className="muted site-detail-note">
                  Key facts for staff working this house. Full details live in
                  each chart.
                </p>
                <div className="individual-highlight-grid">
                  {siteIndividuals.map((p) => {
                    const highlights = individualHighlights(
                      p.id,
                      p.profile,
                      workspace?.monthly?.equipment ?? [],
                    );
                    // Show clinical-risk-first highlights, capped; extras roll
                    // into "+N more". The whole card opens the chart, so the
                    // overflow hint is satisfied by tapping anywhere on it.
                    const visibleHighlights = highlights.slice(
                      0,
                      MAX_INDIVIDUAL_HIGHLIGHTS,
                    );
                    const overflowCount =
                      highlights.length - visibleHighlights.length;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="individual-highlight-card"
                        aria-label={`${p.name} — open chart`}
                        onClick={() => onOpenIndividual({ individualId: p.id })}
                      >
                        <div className="individual-highlight-top">
                          <Avatar
                            name={p.name}
                            color={p.color}
                            src={p.photoUrl}
                          />
                          <h3>{p.name}</h3>
                          <span className="individual-highlight-open">
                            Open chart
                          </span>
                        </div>
                        {visibleHighlights.length > 0 ? (
                          <>
                            <dl className="individual-highlight-list">
                              {visibleHighlights.map((h) => (
                                <div
                                  key={h.label}
                                  className={
                                    h.tone === "alert"
                                      ? "individual-highlight-row is-alert"
                                      : "individual-highlight-row"
                                  }
                                >
                                  <dt>{h.label}</dt>
                                  <dd>{h.value}</dd>
                                </div>
                              ))}
                            </dl>
                            {overflowCount > 0 && (
                              <p className="individual-highlight-more">
                                +{overflowCount} more — open chart
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="muted">
                            No clinical highlights yet — open chart to add.
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {/* Founder directive + PR #139 review: the weekly coverage board
                lives inside the home, not on the Overview — a house manager's
                Overview no longer carries it, so this is where they (and any
                other coverage editor) run weekly staffing, post open shifts,
                and edit the regular house hours. The board keeps its own
                permission gate (canEditSiteReview / hub.manage_schedule) and
                renders nothing for roles that cannot edit coverage, so the
                gate here is exactly the Overview board's gate. */}
            <SiteCoverageBoard siteId={site.id} />
            <div className="panel">
              <h2>Site facts</h2>
              <dl className="fact-list">
                {factRows.map((f) => (
                  <div key={f.term}>
                    <dt>{f.term}</dt>
                    <dd>{f.detail}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </>
        )}

        {activeTab === "individuals" && (
          <div className="card-grid">
            {siteIndividuals.length === 0 && (
              <Empty
                mark="none"
                title={placementsReadable ? "No individuals" : PLACEMENTS_NOT_IN_ACCESS}
                text={
                  placementsReadable
                    ? "No one is placed at this home yet."
                    : "Your role does not include Individual records, so who is placed here is not shown. This is not a placement count."
                }
              />
            )}
            {siteIndividuals.map((p) => (
              <button
                key={p.id}
                type="button"
                className="panel person-card"
                onClick={() => onOpenIndividual({ individualId: p.id })}
              >
                <div className="person-card-top">
                  <Avatar name={p.name} color={p.color} src={p.photoUrl} />
                  <ArrowUpRight size={18} />
                </div>
                <h2>{p.name}</h2>
                <p className="site-person-open">Open chart</p>
              </button>
            ))}
          </div>
        )}

        {activeTab === "audits" && !loading.audits && (
          <div className="panel">
            <h2>QA Review</h2>
            <div className="site-qa-body">
              <SiteQaReview
                siteId={siteId}
                siteName={site.name}
                onReviewUpdated={() => setQaVersion((version) => version + 1)}
              />
            </div>
          </div>
        )}

        {activeTab === "reporting" && (
          <GerTab
            key={siteId}
            siteId={siteId}
            siteName={site.name}
            individuals={siteIndividuals}
          />
        )}

        {activeTab === "checklists" && (
          <>
            {/* Issue #94: Drills FIRST. Visible to everyone who can open the
                site detail page (the OLD Drills-tab gate) — it must not
                inherit the checklist-permissions gate below. */}
            {canSeeSiteDrills(session) && (
              <SiteDrillsSchedule
                siteId={siteId}
                siteName={site.name}
                drills={siteDrills}
              />
            )}
            {canSeeSiteChecklists(session) && (
              <>
                {/* Issue #94: the drills schedule leads this tab, so the monthly
                    drills logging block is hidden here (drill recording stays
                    on the Monthly checks page). */}
                <SiteMonthlyChecks siteId={siteId} showDrills={false} />
                <div className="panel">
                  <div className="panel-heading">
                    <h2>HM weekly checklists</h2>
                    <div className="drill-toolbar">
                      <label>
                        Month
                        <select
                          aria-label="Checklists month filter"
                          value={checklistMonth}
                          onChange={(e) =>
                            setChecklistMonth(e.target.value as string | "all")
                          }
                        >
                          <option value="all">All months</option>
                          {checklistMonths.map((key) => (
                            <option key={key} value={key}>
                              {monthLabel(key)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="button"
                        disabled={exportBusy !== null}
                        onClick={() =>
                          void exportTabSection("checklists", "download", checklistMonth)
                        }
                      >
                        <Download size={16} /> Download
                      </button>
                      <button
                        type="button"
                        className="button"
                        disabled={exportBusy !== null}
                        onClick={() =>
                          void exportTabSection("checklists", "print", checklistMonth)
                        }
                      >
                        <Printer size={16} /> Print
                      </button>
                    </div>
                  </div>
                  {exportError && (
                    <p className="form-error" role="alert">
                      {exportError}
                    </p>
                  )}
                  {checklists === null && <p role="status">Loading weekly checklists…</p>}
                  {checklists !== null && !overviewError && !filteredChecklists.length && (
                    <Empty
                      mark="none"
                      title="No checklists"
                      text={
                        checklistMonth === "all"
                          ? "No weekly checklists filed for this home yet."
                          : `No weekly checklists filed for ${monthLabel(checklistMonth)}.`
                      }
                      actions={
                        onOpenPage &&
                        (pageVisible(session, "Weekly checklist") ||
                          pageVisible(session, "Checklist assignments")) ? (
                          <button
                            type="button"
                            className="button primary"
                            onClick={() =>
                              onOpenPage(
                                pageVisible(session, "Weekly checklist")
                                  ? "Weekly checklist"
                                  : "Checklist assignments",
                              )
                            }
                          >
                            Start weekly checklist
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                  {!!filteredChecklists.length && (
                    <ul className="record-list">
                      {filteredChecklists.map((c) => (
                        <li key={c.id} className="record-row">
                          <div>
                            <strong>Week of {formatDate(c.weekOf)}</strong>
                            <span className="muted">
                              {" "}
                              · {c.items.filter((i) => i.answer).length}/{c.items.length} items answered
                            </span>
                          </div>
                          <Badge
                            status={
                              c.status === "submitted"
                                ? "Complete"
                                : c.status === "overdue" || c.late
                                  ? "Needs attention"
                                  : "On track"
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                  {onOpenPage &&
                    !!filteredChecklists.length &&
                    (pageVisible(session, "Weekly checklist") ||
                      pageVisible(session, "Checklist assignments")) && (
                      <div className="site-panel-actions">
                        <button
                          type="button"
                          className="button"
                          onClick={() =>
                            onOpenPage(
                              pageVisible(session, "Weekly checklist")
                                ? "Weekly checklist"
                                : "Checklist assignments",
                            )
                          }
                        >
                          Open weekly checklist
                        </button>
                      </div>
                    )}
                </div>
                <div className="panel">
                  <div className="panel-heading">
                    <h2>Weekly service logs</h2>
                    <div className="drill-toolbar">
                      <label>
                        Month
                        <select
                          aria-label="Service logs month filter"
                          value={serviceLogMonth}
                          onChange={(e) =>
                            setServiceLogMonth(e.target.value as string | "all")
                          }
                        >
                          <option value="all">All months</option>
                          {serviceLogMonths.map((key) => (
                            <option key={key} value={key}>
                              {monthLabel(key)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="button"
                        disabled={exportBusy !== null}
                        onClick={() =>
                          void exportTabSection("serviceLogs", "download", serviceLogMonth)
                        }
                      >
                        <Download size={16} /> Download
                      </button>
                      <button
                        type="button"
                        className="button"
                        disabled={exportBusy !== null}
                        onClick={() =>
                          void exportTabSection("serviceLogs", "print", serviceLogMonth)
                        }
                      >
                        <Printer size={16} /> Print
                      </button>
                    </div>
                  </div>
                  {exportError && (
                    <p className="form-error" role="alert">
                      {exportError}
                    </p>
                  )}
                  <p className="muted section-note">
                    Service logs are a separate record from the weekly checklist.
                  </p>
                  {filteredServiceLogs.length === 0 && (
                    <Empty
                      mark="none"
                      title="No service logs"
                      text={
                        serviceLogMonth === "all"
                          ? "No service log entries filed for this home yet."
                          : `No service log entries filed for ${monthLabel(serviceLogMonth)}.`
                      }
                      actions={
                        onOpenPage && pageVisible(session, "Weekly checklist") ? (
                          <button
                            type="button"
                            className="button primary"
                            onClick={() => onOpenPage("Weekly checklist")}
                          >
                            File a service log
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                  {filteredServiceLogs.length > 0 && (
                    <ul className="record-list">
                      {filteredServiceLogs.map((log) => (
                        <li key={log.id} className="record-row">
                          <div>
                            <strong>{SERVICE_LOG_KIND_LABELS[log.kind] ?? log.kind}</strong>
                            <span className="muted"> · week of {formatDate(log.weekOf)}</span>
                            <p>{log.detail}</p>
                            {(log.staffName || log.dateTime) && (
                              <span className="muted">
                                {[plainText(log.staffName ?? ""), log.dateTime ? formatDate(log.dateTime) : ""]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {activeTab === "training" && !loading.training && (
          <>
            {trainingNotice && <p className="muted" role="status">{trainingNotice}</p>}
            {trainingRows && (
              <SiteTrainingReadiness
                siteId={siteId}
                siteName={siteName}
                rows={trainingRows}
                ownOnly={!readsTraining}
                individualIds={siteIndividuals.map((person) => person.id)}
                plans={siteIndividuals.flatMap((person) => {
                  const plan = workspace?.planStacks.find((row) => row.individualId === person.id)?.carePlan;
                  return plan ? [{ ...plan, individualId: person.id, name: plainText(person.name) }] : [];
                })}
                canAssign={!!session && can(session, "hr.view_staff")}
                onChanged={(message) => {
                  setTrainingNotice(message);
                  setTrainingRows(null);
                  setTrainingReload((n) => n + 1);
                }}
                onOpenTraining={
                  onOpenPage && pageVisible(session, "Training")
                    ? () => onOpenPage("Training")
                    : undefined
                }
              />
            )}
            <div className="panel">
              <h2>Delegations at this home</h2>
              {!delegations?.length && (
                <Empty
                  mark="none"
                  title="No delegations"
                  text="No delegation templates are activated for this home."
                />
              )}
              {!!delegations?.length && (
                <ul className="record-list">
                  {delegations.map((d) => (
                    <li key={d.id} className="record-row">
                      <div>
                        <strong>{d.templateName}</strong>
                        <span className="muted">
                          {" "}
                          · {d.templateCategory} · activated {formatDate(d.activatedAt)}
                        </span>
                      </div>
                      <Badge
                        status={delegationStatusLabel(delegationStatusForActivation(d))}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="panel">
              <h2>{readsTraining ? "Staff training & certificates" : "Your training & certificates"}</h2>
              {!trainingRows?.length && !readsTraining && (
                <p className="muted">You are not on the staff list for this home.</p>
              )}
              {!trainingRows?.length && readsTraining && (
                <Empty mark="none" title="No staff" text="No staff are assigned to this home." />
              )}
              {!!trainingRows?.length && readsTraining && !readsCertificates && (
                <p className="muted">Other staff's certificates are not part of your access, so they are not shown here.</p>
              )}
              {!!trainingRows?.length && (
                <ul className="record-list">
                  {trainingRows.map((row) => (
                    <li key={row.userId} className="record-row">
                      <div>
                        <strong>{row.name}</strong>
                        <span className="muted"> · {row.role}</span>
                        {row.failed ? (
                          <p className="muted">Training record unavailable.</p>
                        ) : (
                          <>
                            <p className="muted">
                              {trainingProgressLine(row.profile, false)}
                              {row.profile && !row.profile.clearedForInRatio
                                ? " · not cleared for in-ratio"
                                : ""}
                            </p>
                            {row.expiringCerts === null && (
                              <p className="muted">Certificates could not be loaded.</p>
                            )}
                            {!!row.expiringCerts?.length && (
                              <p className="muted">
                                {row.expiringCerts.length} certificate
                                {row.expiringCerts.length === 1 ? "" : "s"} expiring within 60 days
                              </p>
                            )}
                          </>
                        )}
                      </div>
                      {row.profile && (
                        <Badge
                          status={row.profile.clearedForInRatio ? "Complete" : "Needs attention"}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {onOpenPage &&
                (pageVisible(session, "Training") || pageVisible(session, "Delegations")) && (
                  <div className="site-panel-actions">
                    <button
                      type="button"
                      className="button"
                      onClick={() =>
                        onOpenPage(pageVisible(session, "Training") ? "Training" : "Delegations")
                      }
                    >
                      Open training
                    </button>
                  </div>
                )}
            </div>
          </>
        )}

        {activeTab === "medications" && !loading.medications && (
          <div className="panel">
            <h2>Medication supply</h2>
            {!medStatus && (
              <Empty
                mark="none"
                title="No data"
                text="Medication supply status is not available for this home."
              />
            )}
            {medStatus && (
              <>
                <div className="site-kpi-grid">
                  <div>
                    <strong>{medStatus.totalMeds}</strong>
                    <span>Medications</span>
                  </div>
                  <div>
                    <strong>{medStatus.okCount}</strong>
                    <span>Stock OK</span>
                  </div>
                  <div>
                    <strong>{medStatus.lowCount}</strong>
                    <span>Running low</span>
                  </div>
                  <div>
                    <strong>{medStatus.criticalCount}</strong>
                    <span>Critical</span>
                  </div>
                  <div>
                    <strong>{medStatus.outCount}</strong>
                    <span>Out</span>
                  </div>
                  <div>
                    <strong>{medStatus.needsCount.length}</strong>
                    <span>Needs a count</span>
                  </div>
                </div>
                <p className="muted site-detail-note">
                  Checked {formatDate(medStatus.checkedOn)}
                  {medStatus.allClear ? " · everything stocked" : " · needs attention"}
                  {medStatus.summary ? ` · ${medStatus.summary}` : ""}
                </p>
                {medStatus.alerts.length + medStatus.needsCount.length > 0 && (
                  <ul className="record-list">
                    {[...medStatus.alerts, ...medStatus.needsCount].map((alert) => {
                      const person =
                        siteIndividuals.find((row) => row.id === alert.individualId)?.name ??
                        "Individual";
                      return (
                        <li key={alert.id} className="record-row">
                          <div>
                            <strong>
                              {person} · {alert.medicationName}
                            </strong>
                            <span className="muted">
                              {" "}
                              · {alert.strength} ·{" "}
                              {alert.status === "unknown" && alert.lastCountedOn !== null
                                ? "Needs a count · "
                                : ""}
                              {supplyAlertDetail(alert)}
                            </span>
                          </div>
                          <Badge
                            status={
                              alert.status !== "low"
                                ? "Needs attention"
                                : "Due soon"
                            }
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
                {onOpenPage && pageVisible(session, "Supply forecast") && (
                  <div className="site-panel-actions">
                    <button
                      type="button"
                      className="button"
                      onClick={() => onOpenPage("Supply forecast")}
                    >
                      Open supply forecast
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "mileage" && (
          <div className="panel">
            <div className="panel-heading">
              <h2>Mileage log</h2>
              <input
                type="month"
                aria-label="Mileage month"
                value={month}
                max={monthKeyOf(todayIso())}
                onChange={(e) => e.target.value && setMonth(e.target.value)}
              />
            </div>
            {loading.mileage && <p className="muted">Loading…</p>}
            {!loading.mileage && (!trips || trips.length === 0) && (
              <Empty
                mark="none"
                title="No trips"
                text={`No mileage trips logged for ${monthLabel(month)}. Open the full mileage log to print or add trips.`}
              />
            )}
            {!!trips?.length && (
              <ul className="record-list">
                {trips.map((t) => (
                  <li key={t.id} className="record-row">
                    <div>
                      <strong>{formatDate(t.tripDate)}</strong>
                      <span className="muted">
                        {" "}
                        · {t.miles} mi · {t.reason}
                        {t.driverName ? ` · ${t.driverName}` : ""}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {onOpenPage && pageVisible(session, "Mileage") && (
              <div className="site-panel-actions">
                <button type="button" className="button" onClick={() => onOpenPage("Mileage")}>
                  Open mileage log
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === "housecard" && (
          <div className="panel">
            <div className="panel-heading">
              <h2>House Card</h2>
            </div>
            <p className="stack-help">
              This home&rsquo;s petty cash ledger: funds received, every
              purchase, and the running balance. House managers sign each
              month closed; the signed statement prints from here.
            </p>
            <HouseCardPanel
              api={api}
              session={session}
              logoDataUrl={workspace?.branding.logoUrl ?? null}
              siteId={siteId}
              siteName={siteName}
              people={siteIndividuals.map((person) => ({
                id: person.id,
                name: person.name,
                dateOfBirth: person.dateOfBirth,
              }))}
            />
          </div>
        )}

        {/* Issue #94: the standalone Drills tab is gone — drills live as the
            first section of the Checklists tab (SiteDrillsSchedule). */}

        {/* Issue #80: the Documents tab becomes Shift notes. Standalone
            document uploads stay reachable via the Documents page. */}
        {activeTab === "shiftnotes" && !loading.shiftnotes && (
          <div className="panel">
            <h2>Shift notes</h2>
            <p className="stack-help">
              Notes staff entered against approved ISP programs for Individuals
              at this home. To enter a note, open the Individual's chart.
            </p>
            {!siteNotes?.length && (
              <Empty
                mark="quiet"
                title="No shift notes yet"
                text="No notes have been entered for this home yet."
                actions={
                  onOpenPage && pageVisible(session, "Documents") ? (
                    <button
                      type="button"
                      className="button"
                      onClick={() => onOpenPage("Documents")}
                    >
                      Open documents
                    </button>
                  ) : undefined
                }
              />
            )}
            {!!siteNotes?.length && (
              <ul className="record-list">
                {siteNotes.map((note) => (
                  <li key={note.id} className="record-row">
                    <div>
                      <strong>
                        {plainText(note.individualName)} · {note.noteDate} · {note.shift}
                        {isLateShiftNote(note)
                          ? ` · ${LATE_SHIFT_NOTE_LABEL}`
                          : ""}
                      </strong>
                      <span className="muted">
                        {" "}
                        · {note.programName} · {note.staffName}
                        {note.scores.length > 0 &&
                          ` · ${note.scores.length} task${note.scores.length === 1 ? "" : "s"} scored`}
                      </span>
                      {note.summary && <p className="muted">{note.summary}</p>}
                    </div>
                    <Badge status={note.shift} />
                  </li>
                ))}
              </ul>
            )}
            {onOpenPage && !!siteNotes?.length && pageVisible(session, "Documents") && (
              <div className="site-panel-actions">
                <button type="button" className="button" onClick={() => onOpenPage("Documents")}>
                  Open documents
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === "staff" && (
          <div className="panel">
            <h2>Staff at this home</h2>
            {siteStaff.length === 0 && (
              <Empty
                mark="none"
                title="No staff"
                text="No staff are assigned to this home yet."
              />
            )}
            {siteStaff.length > 0 && (
              <ul className="record-list">
                {siteStaff.map((s) => (
                  <li key={s.id} className="record-row">
                    <div>
                      <span className="person-cell">
                        <Avatar name={s.name} small />
                        <strong>{s.name}</strong>
                      </span>
                      <p className="muted">
                        {s.role}
                        {s.username || s.email ? ` · ${s.username || s.email}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
            </>
          )}
        </TabsPanel>
      ))}
      </Tabs>
    </div>
  );
}
