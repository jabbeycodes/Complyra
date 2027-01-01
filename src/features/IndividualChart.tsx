import { everyStaff } from "../data/staffDeactivation";
import Consents from "./consents/Consents";
import { trainingAtCurrentHouse } from "../data/individualTransfer";
import CareScreeningSection from "./CareScreeningSection";
import { canViewIndividualReadiness, useIndividualReadiness } from "./readiness/useIndividualReadiness";
import { IndividualReadinessPanel } from "./readiness/IndividualReadinessSummary";
import AdmissionOwnerCard, { carePlanOwnerText, useAdmissionOwner } from "./ownership/AdmissionOwnerCard";
import { useCallback, useEffect, useRef, useState } from "react";
import ChartSectionNav from "./ChartSectionNav";
import "./chartRefresh.css";
import { formatPillCount } from "./mobile/medcount";
import {
  boardSupplyText,
  countEntryExpected,
  countEntryPrefill,
  countUnknownNote,
  staleCountNote,
  lastRecordedCount,
  medOnHand,
  medSupplyClaim,
  medSupplyDisplayState,
  recordedCountLabel,
  MED_ON_HAND_EXPLANATION,
  unchartedDosesNote,
  unchartedDosesSinceCount,
} from "../data/medInventory";
import { APPOINTMENTS_TAB_ID, NEW_MED_ORDER_ID } from "./sectionLinks";
import { landOnSection, openAtSection } from "../navigation/scrollPlace";
import { formatCentralTime } from "./mobile/mar";
import type {
  MedDoseMark,
  MedInventoryView,
  PrnDoseLog,
} from "../data/types";
import {
  ArrowLeft,
  Archive,
  Download,
  DoorOpen,
  Home,
  RotateCcw,
  FileText,
  History,
  Pill,
  Printer,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Badge, DueChip, Empty, formatDate, PageHeading } from "../components";
import { confirmDialog } from "../components/ConfirmDialog";
import StatusBadge from "../components/StatusBadge";
import {
  medSupplyBadgeLabel,
  medSupplyStatusFromInventory,
} from "../data/complianceStatus";
import { useData } from "../data/DataProvider";
import { planForReadiness } from "../data/planStaff";
import {
  canLogPrnDose,
  canRecordDelivery,
  canSeeChartOverview,
  canSeeChartWidgets,
  canSeeMeds,
  canSignTrainingAsHm,
  countdownLabel,
  pcspTaskSummary,
  todayIso,
} from "../data/chart";
import { shiftClockFromFacts } from "../data/dueItems";
import { addDaysIso } from "../data/menuRecords";
import {
  clinicianScheduleLabel,
  displayStaffTitle,
  progressNoteName,
  waiverServiceNames,
} from "../data/shiftNotes";
import { planScaleNames } from "../data/ispConfiguration";
import { SERVICE_TYPE_LABELS } from "../data/siteReview";
import {
  canCompleteAppointments,
  canManageAppointments,
  canSeeAppointments,
  caseloadAppointmentsFromWorkspace,
  type AppointmentDraft,
} from "../data/appointments";
import type { AppointmentFollowUp } from "../data/consultationForms";
import { findAppointmentOverlaps, overlapsToConfirm, saveCheckingOverlap } from "../data/appointmentSafeguards";
import { runPrintable, storedFile } from "../data/openFile";
import { settleWithin } from "../data/settleWithin";
import { planSignatureLine } from "../data/planSignatures";
import { IMAGE_LIMIT_MS, imageDataUrlForPdf } from "../data/pdfImage";
import {
  canEditCover,
  canSeeRenewals,
  canToggleDelegation,
  canRemoveRenewalFile,
  ChartChangeIncompleteError,
  canUploadRenewal,
  isObligationActive,
  renewalBadge,
  type ClinicalEvidenceKind,
  type Allergy,
} from "../data/planStack";
import { can, roleLabel } from "../data/status";
import {
  delegationStatusForObligation,
  delegationStatusLabel,
  type DelegationStatus,
} from "../data/delegationStatus";
import { MED_ADMIN_CLEARANCE_MESSAGE } from "../data/medClearance";
import { useMedAdminLockState } from "./medAdminLock";
import AssignedDocsPanel from "./AssignedDocsPanel";
import PhysicianOrdersList from "./medicationOrders/PhysicianOrdersList";
import IntakeStatus from "./documents/IntakeStatus";
import ChartDocuments from "./documents/ChartDocuments";
import { generateConsultationPacket } from "./appointments/generateConsultationPacket";
import ChartOverview from "./ChartOverview";
import ProfilePhoto from "./photos/ProfilePhoto";
import HealthCard from "./HealthCard";
import HealthTrackSection from "./healthTrack/HealthTrackSection";
import type { LeaveCheck } from "./healthTrack/leaveCheck";
import BehaviorSection from "./behavior/BehaviorSection";
import MonthlyEquipmentCard from "./MonthlyEquipmentCard";
import AloneTimeCard from "./AloneTimeCard";
import MarCard from "./MarCard";
import MedicationOrdersCard from "./medicationOrders/MedicationOrdersCard";
import { useDosesSavedElsewhere } from "../data/savedElsewhere";
import { MedAllergyFlag, confirmGiven, saveCheckingMedications } from "./medAllergy";
import { medicationAllergyAlert, mustNotGive, orderAllergyReview } from "../data/medicationAllergy";
import MedicationScriptLink from "./medicationOrders/MedicationScriptLink";
import ReconciliationCard from "./medicationOrders/ReconciliationCard";
import ChartMessagesCard from "./messaging/ChartMessagesCard";
import TrainingSignCard from "./TrainingSignCard";
// LIFE EVENTS: per-Individual significant-events timeline (context
// section — sits with the profile/context blocks, before the clinical
// trackers below).
import LifeEventsCard from "./lifeEvents/LifeEventsCard";
import EmergencySheetCard from "./emergencySheet/EmergencySheetCard";
import { emergencySheetFacts, loadEmergencySheet } from "./emergencySheet/loadEmergencySheet";
import MonthlyPacketCard from "./monthlyPacket/MonthlyPacketCard";
import { readPrintChoices, rememberPrint, type PrintFields } from "../data/printChoices";
import { loadMonthlyPacket } from "./monthlyPacket/loadMonthlyPacket";
import { canAccessReportLibrary } from "./reports/reportLibrary";
import FamilyAccessCard from "./family/FamilyAccessCard";
// Issue #81: agency-branded Individual face sheet (distinct from the
// appointment-scoped consultation packet).
import {
  buildIndividualProfilePdf,
  individualProfileFileName,
} from "../pdf/individualProfilePdf";
import { buildShiftNotesPdf, shiftNotesFileName } from "../pdf/shiftNotesPdf";
// LIFEPATH-P3: hook the delegation form detail into the chart's delegation section.
import DelegationFormDetail from "./delegations/DelegationFormDetail";
// LIFEPATH-P6: med inventory countdown panel (minimal hook — inventory only)
import MedInventoryCard from "./medInventory/MedInventoryCard";
import ControlledMedicationControl from "./controlledCounts/ControlledMedicationControl";
import { DeliveryForm } from "./medInventory/DeliveryForm";
// Issue #80: ISP / PCSP task config + shift-note entry.
import IspConfigSection from "./isp/IspConfigSection";
import ShiftNoteSection from "./isp/ShiftNoteSection";
import IspDataEntry from "./isp/IspDataEntry";
import { useIspData } from "./isp/useIspData";
import { useRecordChartView } from "./useRecordChartView";
import {
  canConfigureIspData,
  canConfigureIspTasks,
  canEnterShiftNotes,
  hasPermission,
  canSeeShiftNotes,
  canSeeMenuEntries,
  canViewMedicationOrders,
  canViewPersonalSpending,
  canTransferIndividual,
  canDischargeIndividual,
} from "../data/permissions";
import { MoveHouseDialog } from "./transfer/MoveHouseDialog";
import { DischargeDialog } from "./discharge/DischargeDialog";
import { ReadmitDialog } from "./discharge/ReadmitDialog";
import { DischargeHistoryList } from "./discharge/DischargeHistoryList";
import type { DischargeHistoryRow } from "../data/individualDischarge";
import { canReadDischarged } from "../data/access";
import { orderExpiryBoardLabel } from "../data/medicationOrders";
import type { MedicationOrder } from "../data/types";
import MenuSection from "./MenuSection";
import PersonalSpendingCard, {
  PersonalFundsGlance,
} from "./personalSpending/PersonalSpendingCard";
const EVIDENCE_OPTIONS: { value: ClinicalEvidenceKind; label: string }[] = [
  { value: "consultation", label: "Consultation note" },
  { value: "doctor_notes", label: "Doctor's notes" },
  { value: "physician_orders", label: "Physician orders" },
  { value: "pdf", label: "PDF / other" },
];

export default function IndividualChart({
  individualId,
  onBack,
  backLabel = "Back to individuals",
  onOpenMessageThread,
  onOpenExtraction,
  initialSection,
  initialMonth,
}: {
  individualId: string;
  onBack: () => void;
  /** NAV-AUDIT: names where Back goes (the page the chart was opened from). */
  backLabel?: string;
  onOpenMessageThread?: (threadId: string) => void;
  /** Intake Phase 2: open Extraction review on an upload (from the intake line). */
  onOpenExtraction?: (uploadId: string) => void;
  /** Wave 6 item 2: deep-link to a chart section (e.g. "chart-meds" from
   * the mobile Med count row). Consumed once the chart body renders;
   * ignored when the section is not rendered for this session. */
  initialSection?: string | null;
  /** T837: the month an equipment check is owed for, when a task opened it. */
  initialMonth?: string;
}) {
  const { api, session, workspace, refresh, showSavedAllergies } = useData();
  // T456: a discharged person's chart opens from the archive, read-only.
  const dischargedPerson = workspace?.dischargedIndividuals?.find((item) => item.id === individualId);
  const archived = Boolean(dischargedPerson);
  const stack =
    workspace?.planStacks.find((item) => item.individualId === individualId) ??
    workspace?.dischargedPlanStacks?.find((item) => item.individualId === individualId);
  const person = workspace?.individuals.find((item) => item.id === individualId) ?? dischargedPerson;
  // HIPAA audit controls: the server keeps a record of who opened this chart.
  useRecordChartView(api, individualId, Boolean(session && stack && person));
  const [error, setError] = useState("");
  // The chart's own ways out ask before an unsaved tracker entry goes.
  const trackerLeave = useRef<LeaveCheck | null>(null);
  const leaveChart = (go: () => void) => {
    if (trackerLeave.current) trackerLeave.current(go);
    else go();
  };
  const [followup, setFollowup] = useState<Record<string, { indication: string; result: string }>>({});
  // LIFEPATH-P3: which delegation's form detail is open (template toggle lives there).
  const [formDelegationId, setFormDelegationId] = useState<string | null>(null);
  // Issue #80: ISP data (hook must run before the early return below).
  const ispEnabled = session !== null && canSeeShiftNotes(session.roleKey);
  const isp = useIspData(api, individualId, ispEnabled);
  // Clearance gate: an uncleared DSP keeps the chart but loses the PRN
  // administration forms (MAR marks live in MarCard, which self-gates;
  // the APIs refuse these writes too).
  // The lock reason names what still gates (D55: never training hours).
  const medLock = useMedAdminLockState(api, session);
  const medLocked = medLock.locked;
  // D63: the one Individual readiness computation (same as the roster and
  // the dashboard). Shown to roles that can read every source it counts.
  const readinessOf = useIndividualReadiness();
  const showReadiness = session !== null && canViewIndividualReadiness(session.roleKey);
  const admissionOwner = useAdmissionOwner(individualId, showReadiness);

  // Med cluster: the board's headline count is the countdown figure (the
  // same baseline-and-burn-down number the mobile MAR shows), and the PRN
  // section lists the per-dose audit records. Loaded here (hooks before
  // the early return); child cards keep their own loads.
  const medsEnabled = session !== null && canSeeMeds(session.roleKey);
  // The board flags a med whose source order is expiring / expired (the
  // supply line alone — "10 pills left · 10 days left" — said nothing
  // about the order running past its review date; simulation wave 4A).
  // Only roles that may open medication orders load them; everyone else
  // simply gets no order labels.
  const ordersEnabled =
    session !== null && canViewMedicationOrders(session.roleKey);
  const [medOrders, setMedOrders] = useState<MedicationOrder[]>([]);
  useEffect(() => {
    if (!ordersEnabled) return;
    let live = true;
    api
      .listMedicationOrders(individualId)
      .then((rows) => {
        if (live) setMedOrders(rows);
      })
      .catch(() => {
        if (live) setMedOrders([]);
      });
    return () => {
      live = false;
    };
  }, [api, individualId, ordersEnabled, workspace]);
  // Follow-ups recorded on this Individual's visits (Health · Overview).
  // Reloads with the workspace, which refreshes when a visit is completed.
  const healthEnabled = session !== null && canSeeAppointments(session.roleKey);
  // Rows are null when the load failed, and count only for the Individual
  // they were read for.
  const [followUpLoad, setFollowUpLoad] = useState<{
    individualId: string;
    rows: AppointmentFollowUp[] | null;
  } | null>(null);
  useEffect(() => {
    if (!healthEnabled) return;
    let live = true;
    api
      // Booked ones too: each booking on the Appointments tab names the
      // follow-up it is for. The Follow-ups card lists the open ones.
      .listAppointmentFollowUps(individualId, { includeBooked: true })
      .then((rows) => {
        if (live) setFollowUpLoad({ individualId, rows });
      })
      .catch(() => {
        if (live) setFollowUpLoad({ individualId, rows: null });
      });
    return () => {
      live = false;
    };
  }, [api, individualId, healthEnabled, workspace]);
  const [medViews, setMedViews] = useState<MedInventoryView[] | null>(null);
  const [medMarks, setMedMarks] = useState<MedDoseMark[]>([]);
  const [prnLogs, setPrnLogs] = useState<PrnDoseLog[]>([]);
  const [prnDraft, setPrnDraft] = useState<
    Record<string, { reason: string; followUp: string }>
  >({});
  // The inventory views load on their own: they are the board's only
  // count source (shared with the forecast card), so a dose-marks or
  // PRN-log failure must not take them down with it — an all-or-nothing
  // load left the board rendering stored-row figures that persistently
  // disagreed with the forecast (batch 33).
  const [medViewsLoad, setMedViewsLoad] = useState<
    "loading" | "ready" | "failed"
  >("loading");
  // Wave 4C: the board's on-hand countdown burns Given marks, so a marks
  // failure must read "On-hand count unavailable" — degrading to an empty
  // list silently rendered the raw recorded count as the on-hand figure.
  const [medMarksLoad, setMedMarksLoad] = useState<
    "loading" | "ready" | "failed"
  >("loading");
  // Wave 7M: the load is a callback so the MAR check-off card can ask for
  // a reload after it records a mark — the countdown and PRN sections
  // read this state, not the card's, and must not wait for a workspace
  // refresh to show a dose someone just recorded. A sequence number keeps
  // a slow, superseded load (another Individual, a newer reload) from
  // writing stale rows.
  const medLoadSeq = useRef(0);
  const dosesElsewhere = useDosesSavedElsewhere();
  const loadMedData = useCallback(async () => {
    if (!medsEnabled) return;
    const seq = ++medLoadSeq.current;
    const current = () => seq === medLoadSeq.current;
    const today = todayIso();
    const from = addDaysIso(today, -370);
    const inventory = api
      .getMedInventory(individualId)
      .then((views) => {
        if (!current()) return;
        setMedViews(views);
        setMedViewsLoad("ready");
      })
      .catch(() => {
        if (current()) setMedViewsLoad("failed");
      });
    const history = Promise.all([
      api.getMedDoseMarksInRange(individualId, from, today),
      api.listPrnDoses(individualId),
    ])
      .then(([marks, logs]) => {
        if (!current()) return;
        setMedMarks(marks);
        setPrnLogs(logs);
        setMedMarksLoad("ready");
      })
      .catch(() => {
        // PRN history degrades to empty; the scheduled on-hand figure
        // reads unavailable (medOnHand) rather than an un-burned count.
        if (current()) setMedMarksLoad("failed");
      });
    await Promise.all([inventory, history]);
  }, [api, individualId, medsEnabled]);

  // A new Individual starts from "loading"; a workspace reload (T527)
  // re-reads in place so the board keeps its height and the page does not
  // jump while the fresh figures load.
  const medLoadedFor = useRef<typeof loadMedData | null>(null);
  useEffect(() => {
    if (medLoadedFor.current !== loadMedData) {
      medLoadedFor.current = loadMedData;
      setMedViewsLoad("loading");
      setMedMarksLoad("loading");
    }
    void loadMedData();
    return () => {
      // Unmount or a new Individual: any in-flight load is now stale.
      medLoadSeq.current += 1;
    };
  }, [loadMedData, workspace, dosesElsewhere]);

  // Wave 6 item 2: honor the section deep-link. The chart's cards load one by
  // one, some of them above the section, so it is kept in view until they are
  // in or the person moves the page.
  useEffect(() => {
    if (initialSection) return openAtSection(initialSection);
  }, [initialSection, individualId]);

  // T455: "Move to another house". After a move the chart reloads; if the
  // viewer no longer reads this person (their old house lost access), the
  // chart goes back rather than showing an empty page.
  const [moveOpen, setMoveOpen] = useState(false);
  const [movedAway, setMovedAway] = useState(false);
  // T456: Discharge / Re-admit. The chart stays open after either; the
  // workspace refresh moves the person between the active list and the
  // archive, and the page re-renders read-only (or editable) in place.
  const [dischargeOpen, setDischargeOpen] = useState(false);
  const [readmitOpen, setReadmitOpen] = useState(false);
  const [statusChanged, setStatusChanged] = useState(false);
  const [dischargeHistory, setDischargeHistory] = useState<DischargeHistoryRow[]>([]);
  // T536: the history is read on the active chart too (a re-admitted person
  // keeps their discharge history), for archive readers only — the same rule
  // as the archived view (private.can_read_discharged).
  const readsDischargeHistory = Boolean(session && canReadDischarged(session));
  useEffect(() => {
    if (!readsDischargeHistory) {
      // No new array (no re-render) when there was nothing to clear.
      setDischargeHistory((rows) => (rows.length === 0 ? rows : []));
      return;
    }
    let live = true;
    api.listDischargeHistory(individualId).then(
      (rows) => { if (live) setDischargeHistory(rows); },
      () => { if (live) setDischargeHistory([]); },
    );
    return () => { live = false; };
  }, [api, individualId, readsDischargeHistory, workspace]);
  useEffect(() => {
    if (movedAway && workspace && !workspace.individuals.some((item) => item.id === individualId)) {
      onBack();
    }
  }, [movedAway, workspace, individualId, onBack]);

  if (!session || !stack || !person) return null;

  const chartSession = session;
  const chartStack = stack;
  const chartPerson = person;
  const widgets = canSeeChartWidgets(chartSession.roleKey);
  const showOverview = canSeeChartOverview(chartSession.roleKey);
  const showAnnuals = canSeeRenewals(chartSession.roleKey);
  const showMeds = canSeeMeds(chartSession.roleKey);
  const showHealth = canSeeAppointments(chartSession.roleKey);
  const manageAppointments = canManageAppointments(chartSession.roleKey);
  const completeAppointments = canCompleteAppointments(chartSession.roleKey);
  const profile = chartStack.profile;
  const delegations = chartStack.required.filter((view) => view.item.kind === "delegation");
  // Issue #80: ISP / PCSP tasks config + shift notes.
  const configureIsp = canConfigureIspTasks(chartSession.roleKey);
  const enterShiftNotes = canEnterShiftNotes(chartSession.roleKey);
  const pcspSeedTitles = [...chartStack.required, ...chartStack.checked]
    .filter((view) => view.item.kind === "pcsp" || view.item.kind === "shift_task")
    .map((view) => view.item.title);
  // Both runners resolve to a success flag: errors are swallowed into the
  // chart error banner (existing display behavior), but callers that close
  // a form on completion — the shift-note form above all — must be able to
  // tell a failed save from a saved one. Callers that ignore the return
  // value behave exactly as before.
  async function runIsp(action: () => Promise<unknown>): Promise<boolean> {
    const ok = await run(() => action().then(() => undefined));
    await isp.reload();
    return ok;
  }

  // T687: the same overlap check as the Appointments page.
  const caseloadVisits = () =>
    caseloadAppointmentsFromWorkspace(workspace?.planStacks ?? [], workspace?.individuals ?? []);
  const appointmentOverlaps = (id: string | null, draft: AppointmentDraft) =>
    findAppointmentOverlaps({ ...draft, id, individualId, siteId: chartPerson.siteId }, caseloadVisits());
  async function saveAppointment(
    id: string | null,
    draft: AppointmentDraft,
    save: (overlapConfirmed: boolean) => Promise<unknown>,
  ): Promise<boolean> {
    let saved = false;
    const before = caseloadVisits().find((row) => row.id === id);
    const overlaps = overlapsToConfirm(before, draft, appointmentOverlaps(id, draft));
    const ok = await run(async () => {
      saved = await saveCheckingOverlap({ overlaps, confirm: confirmDialog, save });
    });
    return ok && saved;
  }

  async function run(action: () => Promise<void>): Promise<boolean> {
    setError("");
    try {
      await action();
      await refresh();
      return true;
    } catch (err) {
      setError((err as Error).message);
      // Part of the change was saved: reload so the chart shows what is
      // actually on file, while the message says what did not finish.
      if (err instanceof ChartChangeIncompleteError) await refresh().catch(() => undefined);
      return false;
    }
  }

  async function saveAllergies(allergies: Allergy[]): Promise<boolean> {
    setError("");
    try {
      // Not run(): the saved list shows at once and the reload follows on its
      // own, and going back saved nothing, so there is nothing to wait for.
      return await saveCheckingMedications(async (confirmedMedicationIds) => {
        const onFile = await api.updateIndividualAllergies(individualId, allergies, { confirmedMedicationIds });
        showSavedAllergies?.(individualId, onFile);
      });
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  // T732: what is printed (or picked to print) here is what the Report
  // Library opens on. Only looking at a chart changes nothing.
  const printingHere = (patch: Partial<PrintFields> = {}) =>
    rememberPrint(chartSession, { individualId, ...patch }, workspace?.individuals ?? []);

  // Issue #81: "Print profile" — agency-branded Individual face sheet with the
  // Overview content. Kept distinct from "Generate consultation", which is
  // appointment-scoped.
  async function printProfile(mode: "print" | "download" = "print") {
    printingHere();
    // T600: report what really happened (printed or downloaded) so the
    // Overview can say so; a silent tap was the defect.
    return (await runPrintable(mode, makeProfile, { toast: true }))?.outcome;
  }

  async function makeProfile() {
    if (!workspace) throw new Error("This chart is still loading. Try again in a moment.");
    const generatedAt = new Date().toISOString();
    const summary = pcspTaskSummary([...chartStack.required, ...chartStack.checked], isp.data?.programs);
    const today = todayIso();
    const siteManagers = (workspace.staff ?? []).filter(
      (member) =>
        ["house_manager", "program_manager"].includes(member.roleKey) &&
        member.siteId === chartPerson.siteId &&
        (!member.expiresOn || member.expiresOn >= today),
    );
    const admins = (workspace.staff ?? []).filter(
      (member) =>
        member.roleKey === "administrator" && (!member.expiresOn || member.expiresOn >= today),
    );
    // LIFE EVENTS: the printed profile carries the timeline too (the PDF
    // builder stamps every page "Digital record generated by Complyrer").
    let lifeEventRows: import("../data/lifeEvents").LifeEventView[] = [];
    try {
      lifeEventRows = await settleWithin(api.listLifeEvents(individualId), IMAGE_LIMIT_MS);
    } catch {
      lifeEventRows = [];
    }
    // T546: the photo prints in color, and a logo stored as a link (not a
    // data URL) is read so it can be embedded; either is skipped if unreadable.
    const [photoDataUrl, logoDataUrl] = await Promise.all([
      imageDataUrlForPdf(chartPerson.photoUrl),
      imageDataUrlForPdf(workspace.branding.logoUrl),
    ]);
    const doc = buildIndividualProfilePdf({
      agencyName: chartSession.agencyName,
      photoDataUrl,
      legalName: profile.legalName.trim() || chartPerson.name,
      lifeEvents: lifeEventRows.map((row) => ({
        eventDate: row.eventDate,
        categoryLabel: row.categoryLabel,
        title: row.title,
        note: row.note,
      })),
      goesBy: profile.goesBy,
      dmhId: profile.dmhId,
      siteName: chartPerson.site,
      dateOfBirth: chartPerson.dateOfBirth,
      pcspActive: summary.active,
      pcspCompleted: summary.completed,
      pcspTasks: summary.tasks,
      diagnosis: profile.diagnosis,
      medications: chartStack.medications.map((med) => ({
        name: med.name,
        strength: med.strength,
        kind: med.kind,
      })),
      agencyContacts: [
        ...siteManagers.map((member) => ({
          name: member.name,
          role: `${member.role} · ${chartPerson.site}`,
        })),
        ...admins.map((member) => ({ name: member.name, role: "Agency administrator" })),
      ],
      guardians: profile.guardians,
      providers: profile.providerContacts,
      generatedByName: chartSession.fullName,
      generatedAt,
      agencyIdentity: chartSession.agencyIdentity,
      logoDataUrl,
    });
    return { name: individualProfileFileName(chartPerson.name, generatedAt), blob: doc.output("blob") as Blob };
  }

  async function openShiftNotes(
    mode: "download" | "print",
    reportDescription: string,
    range: { from: string; to: string },
  ) {
    setError("");
    await runPrintable(mode, () => makeShiftNotes(reportDescription, range), { toast: true });
  }

  async function makeShiftNotes(reportDescription: string, range: { from: string; to: string }) {
    if (!workspace || !isp.data) return null;
    // T690: the chart holds the newest 30 notes; the printed range needs all of them.
    const data = await api.getIspData(individualId, range);
    const generatedAt = new Date().toISOString();
    const printed = {
      from: range.from,
      to: range.to,
      notes: data.notes,
    };
    const { from, to } = printed;
    const titleById = new Map(
      everyStaff(workspace).map((member) => [
        member.id,
        member.role || roleLabel(member.roleKey),
      ]),
    );
    const notes = printed.notes.map((note) => ({
      ...note,
      location: note.location?.trim() || chartPerson.site,
      staffTitle: note.staffTitle?.trim() || titleById.get(note.staffUserId) || "",
    }));
    const program = data.programs.find((row) => notes.some((note) => note.programId === row.id))
      ?? data.programs[0];
    const levelLabels: Record<string, { shortLabel: string; caption: string }> = {};
    for (const method of data.scoringMethods) {
      for (const level of method.levels) {
        levelLabels[level.id] = { shortLabel: level.shortLabel, caption: level.caption };
      }
    }
    const doc = buildShiftNotesPdf({
      agencyName: chartSession.agencyName,
      individualName: progressNoteName(profile.legalName.trim() || chartPerson.name),
      dateOfBirth: chartPerson.dateOfBirth,
      siteName: chartPerson.site,
      programName: program?.name ?? notes[0]?.programName ?? "ISP program",
      from,
      to,
      notes,
      levelLabels,
      reportDescription,
      timeZone: "US/Central",
      programId: program?.id,
      programStatus: program ? (program.status === "approved" ? "Approved" : program.status === "draft" ? "Draft" : "Superseded") : "",
      scheduleLabel: program ? clinicianScheduleLabel(program.schedule) : "",
      frequency: program?.maxEntriesPerDay ?? null,
      scoringMethodName: (program ? planScaleNames(program, data.scoringMethods) : "") || (notes[0]?.scoringMethodName ?? ""),
      goalService: program?.goalService,
      completionCriteria: program?.completionCriteria,
      scheduleComment: program?.scheduleComment,
      generatedByName: chartSession.fullName,
      generatedAt,
      agencyIdentity: chartSession.agencyIdentity,
      logoDataUrl: workspace.branding.logoUrl ?? null,
    });
    printingHere({ from, to });
    return { name: shiftNotesFileName(chartPerson.name, from, to), blob: doc.output("blob") as Blob };
  }

  async function openFile(
    type: "renewal" | "discontinue" | "training" | "version" | "consultation",
    id: string,
    mode: "download" | "print",
  ) {
    await run(async () => {
      await runPrintable(mode, () => api.getChartFile({ type, id }).then((file) => storedFile(file)), { toast: true });
    });
  }

  const chartRootRef = useRef<HTMLDivElement | null>(null);

  async function generatePacket(
    appointment: (typeof chartStack.appointments)[number],
    mode: "download" | "print",
  ) {
    // Errors propagate: the Generate button reports them beside itself
    // (X10 — this used to return silently, or set the chart-top banner
    // far out of view of the Health card).
    if (!workspace) throw new Error("The chart is still loading.");
    return generateConsultationPacket({
      recordGenerated: (id) => api.recordConsultationPacketGenerated(id),
      session: chartSession,
      workspace,
      person: chartPerson,
      profile,
      appointment,
      medications: chartStack.medications,
      mode,
    });
  }

  // T665: "Assigned staff" lists the same people readiness counts; a sheet
  // from someone who left the house stays on the chart, but apart.
  const houseTraining = trainingAtCurrentHouse(stack.staffTraining, stack.currentHouseStaffIds);
  const earlierTraining = stack.staffTraining.filter((row) => !houseTraining.includes(row));
  const trainingCard = (row: (typeof houseTraining)[number]) => (
    <TrainingSignCard
      key={row.checklist.id}
      row={row}
      canCheck={
        chartSession.userId === row.checklist.staffUserId &&
        !row.checklist.staffSignedAt
      }
      canSignStaff={chartSession.userId === row.checklist.staffUserId}
      canSignHm={canSignTrainingAsHm(chartSession.roleKey)}
      onInitial={(lineId) =>
        run(() => api.initialTrainingLine(row.checklist.id, lineId))
      }
      onDownload={() => openFile("training", row.checklist.id, "download")}
      onPrint={() => openFile("training", row.checklist.id, "print")}
    />
  );

  return (
    <div className="individual-chart" ref={chartRootRef}>
      <PageHeading
        title={person.name}
        description={`${person.site}${
          profile.dmhId ? ` · DMH ${profile.dmhId}` : ""
        }`}
      >
        <button className="button" onClick={() => leaveChart(onBack)}>
          <ArrowLeft size={16} /> {backLabel}
        </button>
        <PersonalFundsGlance individualId={individualId} />
        {/* D70: discharge is the usual lifecycle step, a move between houses is rare. */}
        {!archived && canDischargeIndividual(session) && (
          <button type="button" className="button chart-move-house" onClick={() => setDischargeOpen(true)}>
            <DoorOpen size={18} aria-hidden="true" /> Discharge
          </button>
        )}
        {!archived && canTransferIndividual(session) && (
          <button type="button" className="button chart-move-house" onClick={() => setMoveOpen(true)}>
            <Home size={18} aria-hidden="true" /> Move to another house
          </button>
        )}
        {archived && canDischargeIndividual(session) && (
          <button type="button" className="button primary chart-move-house" onClick={() => setReadmitOpen(true)}>
            <RotateCcw size={18} aria-hidden="true" /> Re-admit
          </button>
        )}
      </PageHeading>
      {dischargeOpen && (
        <DischargeDialog
          individualId={individualId}
          personName={person.name}
          onDischarged={() => setStatusChanged(true)}
          onClose={() => {
            setDischargeOpen(false);
            if (statusChanged) void refresh().catch(() => undefined);
          }}
        />
      )}
      {readmitOpen && (
        <ReadmitDialog
          individualId={individualId}
          personName={person.name}
          onReadmitted={() => setStatusChanged(true)}
          onClose={() => {
            setReadmitOpen(false);
            if (statusChanged) void refresh().catch(() => undefined);
          }}
        />
      )}
      {archived && dischargedPerson && (
        <section className="chart-archived-banner" role="status" aria-label="Discharged">
          <p className="chart-archived-title">
            <Archive size={22} aria-hidden="true" /> <strong>Discharged — read-only</strong>
          </p>
          <p>
            {dischargedPerson.reasonLabel ? `Reason: ${dischargedPerson.reasonLabel}. ` : ""}
            Last lived at {dischargedPerson.site}.
            {dischargedPerson.dischargedByName ? ` Discharged by ${dischargedPerson.dischargedByName}.` : ""}
          </p>
          {dischargedPerson.note && <p>Note: {dischargedPerson.note}</p>}
          <p className="chart-archived-help">
            The whole chart is kept for audit. Nothing new can be recorded until this person is re-admitted.
          </p>
          {dischargeHistory.length > 1 && (
            <details className="chart-archived-history">
              <summary>Discharge and re-admission history ({dischargeHistory.length})</summary>
              {/* D68: no discharge / re-admission date on screen; status, reason, house, who and the note only. */}
              <DischargeHistoryList rows={dischargeHistory} />
            </details>
          )}
        </section>
      )}
      {/* T536: after a re-admission the discharge history stays on the chart,
          for archive readers only. Collapsed so the active chart stays the page. */}
      {!archived && dischargeHistory.length > 0 && (
        <section className="chart-discharge-history" aria-label="Discharge history">
          <details className="chart-archived-history">
            <summary>
              <History size={18} aria-hidden="true" /> Discharge and re-admission history ({dischargeHistory.length})
            </summary>
            <DischargeHistoryList rows={dischargeHistory} />
          </details>
        </section>
      )}
      {moveOpen && (
        <MoveHouseDialog
          individualId={individualId}
          personName={person.name}
          onMoved={() => setMovedAway(true)}
          onClose={() => {
            setMoveOpen(false);
            if (movedAway) void refresh().catch(() => undefined);
          }}
        />
      )}

      {error && <p className="form-error">{error}</p>}

      {/* T597 (founder, 2026-12-21): no medication-consent banner on the
          chart header. A consent gap shows in the chart's Consents and
          readiness lists and the consent register; it never blocks a dose
          (D65), and no banner appears on the MAR either. */}

      <ChartSectionNav rootRef={chartRootRef} />

      {/* T456: a discharged person's chart reads in full but every control
          below is switched off (fieldset disabled); the database refuses
          the writes as well. */}
      <fieldset className="chart-archive-body" disabled={archived}>
      <legend className="sr-only">{archived ? "Discharged person's chart, read-only" : "Chart"}</legend>

      {showOverview && workspace && (
        <ChartOverview
          person={chartPerson}
          profile={profile}
          stack={chartStack}
          staff={workspace.staff ?? []}
          sessionRoleKey={chartSession.roleKey}
          onUpdateContacts={(patch) =>
            api.updateIndividualContacts(chartPerson.id, patch).then(() => undefined)
          }
          onUpdateDiagnosis={(diagnosis) =>
            api.updateIndividualDiagnosis(chartPerson.id, diagnosis).then(() => undefined)
          }
          onPrintProfile={printProfile}
          emergencySheetSlot={
            <>
              <EmergencySheetCard
                profile={profile}
                facts={emergencySheetFacts(chartPerson, chartStack)}
                load={() => {
                  printingHere();
                  return loadEmergencySheet({ api, session: chartSession, workspace, individualId });
                }}
              />
              {canAccessReportLibrary(chartSession.roleKey) && (
                <MonthlyPacketCard
                  chosenMonth={readPrintChoices(chartSession).shared.monthKey}
                  onMonth={(monthKey) => printingHere({ monthKey })}
                  load={(month) => {
                    printingHere({ monthKey: month });
                    return loadMonthlyPacket({ api, session: chartSession, workspace, individualId, month });
                  }}
                />
              )}
            </>
          }
          ispPrograms={isp.data?.programs}
          photoSlot={<ProfilePhoto person={chartPerson} />}
          intakeSlot={
            <IntakeStatus
              individualId={chartPerson.id}
              providerContacts={profile.providerContacts}
              onOpenExtraction={onOpenExtraction && ((id) => leaveChart(() => onOpenExtraction(id)))}
            />
          }
          run={run}
        />
      )}

      <div className="chart-grid">
        {showReadiness && (
          <IndividualReadinessPanel
            readiness={readinessOf(individualId)}
            planOwner={carePlanOwnerText(admissionOwner.view)}
            canExclude={canEditCover(chartSession.roleKey)}
            onExclude={async (itemKey, reason) => {
              // Resolves only once the stored row is read back (T524). A
              // reload hiccup afterwards never turns a confirmed save into an
              // error, and never ends the session (T525).
              await api.setReadinessExclusion(individualId, itemKey, reason);
              await refresh().catch(() => undefined);
            }}
          />
        )}
        {showReadiness && !archived && (
          <AdmissionOwnerCard individualId={individualId} siteId={chartPerson.siteId} state={admissionOwner} />
        )}
        <CareScreeningSection key={individualId} individualId={individualId} pcspOnFile={Boolean(stack.carePlan)} />
        {!stack.carePlan && showReadiness && (
          <section className="chart-widget" id="chart-pcsp" aria-labelledby="care-plan-heading">
            <h2 id="care-plan-heading">Care plan (PCSP)</h2>
            <p>
              {stack.carePlanWaiting
                ? "A PCSP is filed and waiting for approval. It becomes the care plan once it is approved."
                : "No PCSP on the chart yet. Add one from Intake, under “File for an existing Individual”."}
            </p>
          </section>
        )}
        {stack.carePlan && (
          <section className="chart-widget" id="chart-pcsp" aria-labelledby="care-plan-heading">
            <h2 id="care-plan-heading">Care plan document</h2>
            <p>{stack.carePlan.title}</p>
            <p>
              {stack.carePlan.versionLabel ? `${stack.carePlan.versionLabel} · ` : ""}
              {planSignatureLine(stack.carePlan)}
            </p>
            {stack.carePlan.documentVersionId && (
              <div className="chart-actions">
                <button
                  className="button"
                  onClick={() =>
                    openFile("version", stack.carePlan!.documentVersionId!, "download")
                  }
                >
                  <Download size={16} /> Download
                </button>
                <button
                  className="button"
                  onClick={() =>
                    openFile("version", stack.carePlan!.documentVersionId!, "print")
                  }
                >
                  <Printer size={16} /> Print
                </button>
              </div>
            )}
          </section>
        )}

        {/* LIFE EVENTS: life-context timeline, right after the profile /
            care-plan context and before the clinical sections. */}
        <LifeEventsCard individualId={individualId} />

        {/* Issue #80: ISP / PCSP task config sits right after Care plan —
            DPM / administrator only (founder lock: Option A). */}
        {widgets && configureIsp && isp.data && (
          <IspConfigSection
            individualId={individualId}
            data={isp.data}
            api={api}
            runIsp={runIsp}
            pcspSeedTitles={pcspSeedTitles}
            canDiscard={canConfigureIspData(chartSession)}
          />
        )}

        {/* T134: ISP data configuration from the PCSP (P1). Gated on the
            session's effective isp.configure (role default OR an active
            per-person grant) — deliberately outside the role-only widget
            gate, since a grant may be given to a DSP. Renders nothing for
            a non-holder; the database re-checks every call. */}
        <IspDataEntry
          api={api}
          session={chartSession}
          individualId={individualId}
          onConfigurationChanged={() => void isp.reload()}
        />

        {widgets && (
          <section className="chart-widget" aria-labelledby="delegations-heading">
            <h2 id="delegations-heading">Delegations</h2>
            <p className="stack-help">
              Delegations do not expire. Turn one off only after a discontinuation
              order is uploaded. The order stays on the chart.
            </p>
            {delegations.length === 0 && <p>No delegations on this chart.</p>}
            {delegations.map((view) => (
              <DelegationBlock
                key={view.item.id}
                title={view.item.title}
                delegationStatus={delegationStatusForObligation(view.item)}
                enabled={view.item.enabled && isObligationActive(view.item)}
                discontinueTitle={view.item.discontinueTitle}
                discontinueFileId={view.item.discontinueFileId}
                canDiscontinue={canToggleDelegation(
                  session.roleKey,
                  session.role,
                  can(session, "requirements.approve"),
                )}
                onOpen={(mode) =>
                  view.item.discontinueFileId
                    ? openFile("discontinue", view.item.discontinueFileId, mode)
                    : Promise.resolve()
                }
                // LIFEPATH-P3: open the RN delegation form detail (exact/improved toggle).
                onViewForm={() => setFormDelegationId(view.item.id)}
                onDiscontinue={(title, file) =>
                  run(() =>
                    api.discontinueDelegation({
                      obligationId: view.item.id,
                      title,
                      file,
                    }),
                  )
                }
              />
            ))}
            {/* LIFEPATH-P3: delegation form detail dialog. */}
            {formDelegationId && (
              <DelegationFormDetail
                obligationId={formDelegationId}
                onClose={() => setFormDelegationId(null)}
              />
            )}
          </section>
        )}

        {showAnnuals && (
          <section className="chart-widget" id="chart-annuals" aria-labelledby="annuals-heading">
            <h2 id="annuals-heading">Upcoming clinical renewals</h2>
            <p className="stack-help">
              Date completed plus days until the exam expires. Uploading a file
              files it as evidence and leaves the due date as it is; only marking
              the upload as a completed renewal sets a new date done and moves
              the next due date to 12 months after it.
            </p>
            {stack.renewals.map((row) => (
              <article key={row.id} className="obligation-card renewal-card">
                <header>
                  <DueChip date={row.nextDueOn} status={renewalBadge(row.status)} />
                  <div>
                    <span className={`kind-pill renewal ${row.status}`}>
                      {row.kind.replace("_", " ")}
                    </span>
                    <h3>{row.title}</h3>
                  </div>
                  <Badge status={renewalBadge(row.status)} />
                </header>
                <p>
                  {row.lastUploadedOn
                    ? `Date done ${formatDate(row.lastUploadedOn)} · `
                    : "No exam on file · "}
                  {countdownLabel(row.nextDueOn)} · Next due {formatDate(row.nextDueOn)}
                  {row.lastDocumentTitle ? ` · ${row.lastDocumentTitle}` : ""}
                </p>
                {row.kind === "physician_orders" && (
                  <PhysicianOrdersList individualId={row.individualId} renewalId={row.id} />
                )}
                {row.files.map((file) => (
                  <div key={file.id} className="chart-actions">
                    <span>
                      {file.title}
                      {file.uploadedOn ? ` · ${formatDate(file.uploadedOn)}` : ""}
                      {file.isCurrent ? " · Current file" : ""}
                    </span>
                    <button
                      className="button"
                      onClick={() => openFile("renewal", file.id, "download")}
                    >
                      <Download size={16} /> Download
                    </button>
                    <button
                      className="button"
                      onClick={() => openFile("renewal", file.id, "print")}
                    >
                      <Printer size={16} /> Print
                    </button>
                    {canRemoveRenewalFile(session.roleKey, {
                      userId: session.userId,
                      uploadedBy: file.uploadedBy ?? row.fileUploadedBy,
                    }) && (
                      <button
                        className="button"
                        onClick={async () => {
                          if (
                            !(await confirmDialog({
                              title: `Remove ${file.title} from ${row.title}?`,
                              body: "The due date does not change. This is recorded in the audit trail.",
                            }))
                          ) {
                            return;
                          }
                          void run(() => api.removeRenewalFile(row.id, file.id));
                        }}
                      >
                        <Trash2 size={16} /> Remove file
                      </button>
                    )}
                  </div>
                ))}
                {canUploadRenewal(session.roleKey) && (
                  <RenewalUpload
                    defaultTitle={row.title}
                    onUpload={(evidenceKind, documentTitle, file, renewal) =>
                      run(() =>
                        api.uploadRenewalEvidence({
                          renewalId: row.id,
                          evidenceKind,
                          documentTitle,
                          file,
                          ...(renewal
                            ? { mode: "renewal" as const, uploadedOn: renewal.completedOn }
                            : { mode: "evidence" as const }),
                        }),
                      )
                    }
                  />
                )}
              </article>
            ))}
          </section>
        )}

        {showHealth && (
          <div id="chart-appointments" className="chart-anchor">
            <HealthCard
            individualName={person.name}
            defaultVisitAddress={profile.address}
            appointments={stack.appointments}
            followUps={
              followUpLoad?.individualId === individualId
                ? followUpLoad.rows ?? "failed"
                : "loading"
            }
            profile={profile}
            canManage={manageAppointments}
            canComplete={completeAppointments}
            overlapsFor={appointmentOverlaps}
            startOnAppointments={initialSection === APPOINTMENTS_TAB_ID}
            onCreate={(draft) =>
              saveAppointment(null, draft, (overlapConfirmed) =>
                api.createAppointment({ individualId, ...draft, overlapConfirmed }),
              )
            }
            onUpdate={(id, draft) =>
              saveAppointment(id, draft, (overlapConfirmed) =>
                api.updateAppointment(id, { ...draft, overlapConfirmed }),
              )
            }
            onDelete={(id) => run(() => api.deleteAppointment(id)).then(() => undefined)}
            onGenerate={generatePacket}
            buildPacketFile={async (appointment, visit) => {
              if (!workspace) throw new Error("The chart is still loading.");
              const file = await generateConsultationPacket({
                recordGenerated: (id) => api.recordConsultationPacketGenerated(id),
                session: chartSession,
                workspace,
                person: chartPerson,
                profile,
                appointment,
                medications: chartStack.medications,
                mode: "file",
                visit,
              });
              if (!file) throw new Error("Could not build the packet.");
              return file;
            }}
            onComplete={(appointment, file, comments) =>
              run(() =>
                api.completeAppointment({
                  appointmentId: appointment.id,
                  file,
                  comments,
                }),
              ).then(() => undefined)
            }
            onOpenConsultation={(fileId) => openFile("consultation", fileId, "download")}
            onSaveAllergies={saveAllergies}
            />
          </div>
        )}

        <MedicationOrdersCard
          individualId={individualId}
          allergies={profile.allergies}
          startNew={initialSection === NEW_MED_ORDER_ID}
        />
        <ReconciliationCard
          individualId={individualId}
          individualName={person.name}
          siteName={person.site}
        />
        {/* THERAP-CORE-GAPS-1: health trackers + behavior supports. Both
            sections self-gate on the session (auditors read-only, HR out). */}
        <HealthTrackSection individualId={individualId} individualName={person.name} leaveRef={trackerLeave} />
        <BehaviorSection individualId={individualId} />

        {showMeds && (
          <section className="chart-widget" id="chart-meds" aria-labelledby="meds-heading">
            <h2 id="meds-heading">Medication board</h2>
            <p className="stack-help">
              After a delivery, record the counted bottle below.{" "}
              {MED_ON_HAND_EXPLANATION}
            </p>
            {stack.medications.length === 0 && <p>No medications on this chart.</p>}
            {stack.medications.map((med) => (
              <article key={med.id} className="obligation-card med-card">
                {(() => {
                  // Headline = the countdown figure (newest count baseline
                  // minus Given marks and PRN doses since), the same number
                  // the mobile MAR shows. The stored row drifts on hosted
                  // because scheduled marks never decrement it.
                  const view = medViews?.find(
                    (row) => row.medicationId === med.id,
                  );
                  // ONE computed count source for this board and the
                  // forecast card below: the inventory view's count state
                  // (medSupplyDisplayState). The stored medication row is
                  // never a count source — its raw pill figure, days-left
                  // and low flag are maintained by different write paths
                  // and persistently disagreed with the forecast in steady
                  // state (batch 33: "0 pills left · 0 days left" here
                  // while the forecast said "No count recorded yet"). While
                  // the views load — or if they fail — the card makes no
                  // supply claim at all.
                  const display = medSupplyDisplayState(view, medViewsLoad);
                  // Wave 4C: THE on-hand figure (medOnHand) — headline,
                  // days left and the count-entry prefill all read it.
                  const onHand =
                    view && display.kind !== "loading" && display.kind !== "unavailable"
                      ? medOnHand(
                          view,
                          medMarksLoad === "ready" ? medMarks : null,
                          todayIso(),
                          medMarksLoad,
                        )
                      : null;
                  const prefill = onHand ? countEntryPrefill(onHand) : null;
                  // The board badge bands the SAME claim the forecast
                  // card below renders (medSupplyClaim — the countdown's
                  // band), never the view's time-based projection
                  // status, which read "out" for stocked meds in the
                  // wave-4 retest (batch 318).
                  const supplyClaim =
                    view && onHand ? medSupplyClaim(view, onHand, todayIso()) : null;
                  const recorded =
                    view && display.kind === "counted" ? lastRecordedCount(view) : null;
                  const medLogs = prnLogs.filter(
                    (log) => log.medicationId === med.id,
                  );
                  // The source order's expiry, when it needs review —
                  // rendered under the supply line as text (never color
                  // alone), matching the orders card's wording.
                  const sourceOrder = med.sourceOrderId
                    ? medOrders.find((order) => order.id === med.sourceOrderId)
                    : undefined;
                  // The view carries the flag. If it could not load, the
                  // board still checks the chart: never silence on a failure.
                  const flagged = view ?? {
                    allergyAlert:
                      medViewsLoad === "failed"
                        ? medicationAllergyAlert(med.name, profile.allergies, orderAllergyReview(sourceOrder))
                        : null,
                  };
                  const orderExpiryNote = sourceOrder
                    ? orderExpiryBoardLabel(sourceOrder, todayIso())
                    : null;
                  return (
                    <>
                <header>
                  <span className={`kind-pill ${med.kind}`}>{med.kind}</span>
                  {med.controlled && (
                    <span className="kind-pill control">
                      <ShieldAlert size={12} /> Control
                    </span>
                  )}
                  <h3>{med.name}</h3>
                  {/* One supply state per med, from the same on-hand
                      claim the forecast card below renders — never two
                      different states (e.g. "Due soon" here and a
                      different band there), and never "Expired" for a
                      stocked med. No badge exists before the views load:
                      a badge derived from the stored row was the batch 21
                      / item 9 "Due soon" flash. */}
                  {view && supplyClaim && supplyClaim.status !== "ok" ? (
                    <StatusBadge
                      status={medSupplyStatusFromInventory(supplyClaim.status)}
                      label={medSupplyBadgeLabel(
                        supplyClaim.status,
                        view.lastCountedOn,
                      )}
                      size="sm"
                    />
                  ) : null}
                </header>
                <MedAllergyFlag med={flagged} />
                <p>
                  {med.strength} ·{" "}
                  {boardSupplyText(
                    display,
                    onHand,
                    med.kind,
                    view?.dosesPerDay ?? med.pillsPerDay,
                  )}
                  {view && display.kind === "counted" && view.lastCountedOn && !recorded
                    ? ` · Last counted ${formatDate(view.lastCountedOn)}`
                    : ""}
                </p>
                {/* Retest batches 286/289/291: the headline above is the
                    computed on-hand count (the same figure the supply
                    forecast and the MAR lead with); the last manual
                    count sits beneath it, always labeled — never a
                    bare number a reader could take for the headline. */}
                {view?.countUnknown && display.kind === "unknown" && (
                  <p className="supply-uncharted-note" role="note">
                    {countUnknownNote(view.countUnknown)}
                  </p>
                )}
                {recorded && (
                  <p className="stack-help" style={{ marginTop: 2 }}>
                    {recordedCountLabel(recorded)}
                  </p>
                )}
                {view && onHand?.kind === "counted" && (() => {
                  // T549: same note the forecast card shows when doses
                  // since the count were never charted.
                  const uncharted = unchartedDosesSinceCount(
                    view,
                    medMarksLoad === "ready" ? medMarks : null,
                    todayIso(),
                  );
                  const note = onHand.stale
                    ? staleCountNote(uncharted)
                    : unchartedDosesNote(uncharted);
                  return note ? (
                    <p className="supply-uncharted-note" role="note">
                      {note}
                    </p>
                  ) : null;
                })()}
                {orderExpiryNote && (
                  <p className="form-error" role="status">
                    {orderExpiryNote} — a prescriber review is needed.
                  </p>
                )}
                {/* D61: the Therap-style script link, for everyone who
                    sees this board (caseload staff, DSPs included). */}
                <MedicationScriptLink
                  fileId={med.prescriptionFileId}
                  medicationName={med.name}
                />
                {canRecordDelivery(session.roleKey) && (
                  <DeliveryForm
                    defaultRemaining={prefill}
                    defaultPerDay={med.pillsPerDay}
                    scheduled={med.kind === "scheduled"}
                    expectedPills={onHand ? countEntryExpected(onHand) : null}
                    onMarkUnknown={
                      view?.countUnknown
                        ? undefined
                        : (reason) =>
                            run(() => api.markMedCountUnknown({ medicationId: med.id, reason }))
                    }
                    onSave={(remainingPills, pillsPerDay, varianceReason) =>
                      run(() =>
                        api.recordMedDelivery({
                          medicationId: med.id,
                          remainingPills,
                          pillsPerDay,
                          varianceReason: varianceReason || undefined,
                        }),
                      )
                    }
                  />
                )}
                <ControlledMedicationControl
                  controlled={med.controlled}
                  roleKey={session.roleKey}
                  onChange={(controlled, reason) => run(() => api.setMedicationControlled(med.id, controlled, reason))}
                />
                {med.kind === "prn" && canLogPrnDose(session.roleKey) && medLocked && (
                  <p className="muted">{medLock.message ?? `${MED_ADMIN_CLEARANCE_MESSAGE}.`}</p>
                )}
                {med.kind === "prn" && canLogPrnDose(session.roleKey) && !medLocked && (
                  <div className="stack">
                    <form
                      className="stack"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const draft = prnDraft[med.id] ?? {
                          reason: "",
                          followUp: "",
                        };
                        void run(async () => {
                          if (!(await confirmGiven(flagged))) return;
                          await api.logPrnDose(med.id, {
                            pills: 1,
                            reason: draft.reason,
                            followUp: draft.followUp || undefined,
                            allergyConfirmed: mustNotGive(flagged),
                          });
                          setPrnDraft((prev) => ({
                            ...prev,
                            [med.id]: { reason: "", followUp: "" },
                          }));
                        });
                      }}
                    >
                      <label>
                        Why {med.name} was given (required)
                        <input
                          value={prnDraft[med.id]?.reason ?? ""}
                          onChange={(event) =>
                            setPrnDraft((prev) => ({
                              ...prev,
                              [med.id]: {
                                reason: event.target.value,
                                followUp: prev[med.id]?.followUp ?? "",
                              },
                            }))
                          }
                        />
                      </label>
                      <label>
                        Follow-up note (optional)
                        <input
                          value={prnDraft[med.id]?.followUp ?? ""}
                          onChange={(event) =>
                            setPrnDraft((prev) => ({
                              ...prev,
                              [med.id]: {
                                reason: prev[med.id]?.reason ?? "",
                                followUp: event.target.value,
                              },
                            }))
                          }
                        />
                      </label>
                      <button
                        className="button"
                        type="submit"
                        disabled={
                          !(prnDraft[med.id]?.reason ?? "").trim()
                        }
                      >
                        <Pill size={16} /> Log dose
                      </button>
                    </form>
                    <form
                      className="stack"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const draft = followup[med.id] ?? { indication: "", result: "" };
                        void run(() =>
                          api.recordPrnFollowup(med.id, draft).then(() => {
                            setFollowup((prev) => ({ ...prev, [med.id]: { indication: "", result: "" } }));
                          }),
                        );
                      }}
                    >
                      <label>
                        Why {med.name} was given
                        <input
                          value={followup[med.id]?.indication ?? ""}
                          onChange={(event) =>
                            setFollowup((prev) => ({
                              ...prev,
                              [med.id]: {
                                indication: event.target.value,
                                result: prev[med.id]?.result ?? "",
                              },
                            }))
                          }
                        />
                      </label>
                      <label>
                        What you saw after
                        <input
                          value={followup[med.id]?.result ?? ""}
                          onChange={(event) =>
                            setFollowup((prev) => ({
                              ...prev,
                              [med.id]: {
                                indication: prev[med.id]?.indication ?? "",
                                result: event.target.value,
                              },
                            }))
                          }
                        />
                      </label>
                      <button className="button secondary" type="submit">
                        Record follow-up
                      </button>
                    </form>
                  </div>
                )}
                {med.kind === "prn" && medLogs.length > 0 && (
                  <div>
                    <strong>PRN dose history</strong>
                    <ul className="person-renewals">
                      {medLogs.slice(0, 8).map((log) => (
                        <li key={log.id}>
                          {formatDate(log.givenOn)} ·{" "}
                          {formatCentralTime(log.givenAt)} —{" "}
                          {formatPillCount(log.pills)} pill
                          {log.pills === 1 ? "" : "s"} ·{" "}
                          {log.reason || "No reason recorded"} · by{" "}
                          {log.givenByName || "staff"}
                          {log.followUp
                            ? ` · Follow-up: ${log.followUp}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                    </>
                  );
                })()}
              </article>
            ))}
            {/* LIFEPATH-P6: inventory countdown (thresholds, corrections, history) */}
            <MedInventoryCard individualId={individualId} />
          </section>
        )}

        <Consents individualId={individualId} />
        {/* PHASE 8: family / guardian read-only access — administrator and
            house manager only (the card renders nothing for anyone else). */}
        <FamilyAccessCard individualId={individualId} personName={chartPerson.name} />
        <MonthlyEquipmentCard key={initialMonth} individualId={individualId} startMonth={initialMonth} />

        {/* Personal spending: this Individual's own money — its own
            ledger on the chart, separate from the home's house card.
            Self-gated by role (nurses and HR never see it); the section
            loads its own data and contains its own errors. */}
        {canViewPersonalSpending(chartSession.roleKey) && (
          <PersonalSpendingCard
            individualId={individualId}
            individualName={person.name}
            dmhId={profile.dmhId ?? ""}
            dateOfBirth={person.dateOfBirth ?? ""}
            siteName={person.site}
            staffOptions={(workspace?.staff ?? [])
              .filter(
                (member) =>
                  member.siteId === person.siteId &&
                  (!member.expiresOn || member.expiresOn >= todayIso()),
              )
              .map(({ id, name, role, site, email }) => ({ id, name, role, site, email }))}
          />
        )}

        {/* Issue #76: today's scheduled-med MAR check-off (clears Overview
            unmarked-medication due items). Wave 7M: gated on med
            visibility (canSeeMeds), not the chart-widget bundle — the
            bundle gate also hid the MAR from DSPs, who administer these
            doses and already see the med board and PRN logging here;
            MarCard itself decides who may press the mark buttons. */}
        {showMeds && (
          <MarCard
            individualId={individualId}
            individualName={person.name}
            siteName={person.site}
            logoDataUrl={workspace?.branding.logoUrl ?? null}
            onMarksChanged={() => void loadMedData()}
            photoUrl={person.photoUrl}
            color={person.color}
            profile={profile}
          />
        )}

        {/* Issue #75: HM alone-time editor (shrinks the required Shift-note
            range on the site Overview; never flags a missing note). */}
        <AloneTimeCard
          individualId={individualId}
          individualName={person.name}
        />

        {/* MESSAGING: conversations linked to this Individual — visible
            only to their participants (the card renders nothing otherwise). */}
        <ChartMessagesCard
          individualId={individualId}
          onOpenThread={onOpenMessageThread && ((id) => leaveChart(() => onOpenMessageThread(id)))}
        />

        <section className="chart-widget" id="chart-staff" aria-labelledby="staff-heading">
          <h2 id="staff-heading">Assigned staff</h2>
          <p className="stack-help">
            Every staff member assigned to this home gets an in-home training
            checklist the first time they are assigned. They check off each
            item, then sign. House manager countersigns.
          </p>
          {stack.carePlan && (
            <p className="stack-help">
              These are training signatures. The PCSP is signed on its own: {planSignatureLine(stack.carePlan)}.
            </p>
          )}
          {houseTraining.length === 0 && (
            <p>No assigned staff training sheets yet.</p>
          )}
          {houseTraining.map(trainingCard)}
          {earlierTraining.length > 0 && (
            <details className="chart-earlier-staff">
              <summary>Earlier staff who no longer work here ({earlierTraining.length})</summary>
              <p className="stack-help">Kept as history. These sheets do not count toward chart readiness.</p>
              {earlierTraining.map(trainingCard)}
            </details>
          )}
        </section>

        {/* Issue #80: Shift notes (ISP Data) — real entry surface. Joshua:
            DPMs also write notes. Keeps the quiet-link anchor honest. */}
        {isp.loading && !isp.data && ispEnabled && (
          <section
            className="chart-widget"
            id="chart-shift-notes"
            aria-labelledby="shift-notes-heading"
          >
            <h2 id="shift-notes-heading">Shift notes</h2>
            <p className="muted">Loading shift notes…</p>
          </section>
        )}
        {ispEnabled && isp.data && (
          <ShiftNoteSection
            individualId={individualId}
            data={isp.data}
            api={api}
            runIsp={runIsp}
            session={chartSession}
            canEnter={enterShiftNotes}
            canConfigure={configureIsp}
            canViewReadiness={
              canConfigureIspData(chartSession) || hasPermission(chartSession, "acknowledgments.manage")
            }
            planSignatures={planForReadiness(workspace, individualId)}
            shiftClock={shiftClockFromFacts(
              workspace?.sites.find((site) => site.id === chartPerson.siteId) ?? {
                dayShiftStart: "06:00",
                eveningShiftStart: "14:00",
                overnightShiftStart: "22:00",
              },
            )}
            staffed24h={workspace?.sites.find((site) => site.id === chartPerson.siteId)?.staffed24h !== false}
            defaultLocation={chartPerson.site}
            staffTitle={displayStaffTitle(chartSession.jobTitle, chartSession.roleKey)}
            staffName={chartSession.fullName}
            legalName={profile.legalName.trim() || chartPerson.name}
            dateOfBirth={chartPerson.dateOfBirth}
            defaultWaiverService={(() => {
              const site = workspace?.sites.find((row) => row.id === chartPerson.siteId);
              const label = site?.serviceType ? SERVICE_TYPE_LABELS[site.serviceType] : "";
              return waiverServiceNames().includes(label) ? label : "";
            })()}
            staffTitles={Object.fromEntries(
              everyStaff(workspace).map((member) => [
                member.id,
                member.role || roleLabel(member.roleKey),
              ]),
            )}
            individualIdLabel={profile.dmhId.trim() || "Not on file"}
            loadBrand={async () => ({
              agencyName: chartSession.agencyName,
              agencyIdentity: chartSession.agencyIdentity,
              logoDataUrl: await imageDataUrlForPdf(workspace?.branding.logoUrl),
            })}
            onOpenNotes={(...args) =>
              openShiftNotes(...args).catch((failure) => setError((failure as Error).message))}
          />
        )}
        {ispEnabled && isp.error && !isp.data && (
          <section
            className="chart-widget"
            id="chart-shift-notes"
            aria-labelledby="shift-notes-heading"
          >
            <h2 id="shift-notes-heading">Shift notes</h2>
            <p className="form-error">{isp.error}</p>
          </section>
        )}

        {/* Menu records: what this Individual ate, per day and meal. Lives
            with the person's other daily records, under the Individuals tab. */}
        {canSeeMenuEntries(chartSession.roleKey) && (
          <MenuSection
            individualId={individualId}
            individualName={person.name}
            siteName={person.site}
          />
        )}

        {/* T598: the chart's own Documents region: this person's document
            records and where each private signing link (D37) stands. */}
        <ChartDocuments
          individualId={individualId}
          personName={chartPerson.name}
          onOpenConsents={() => landOnSection("chart-consents")}
        />
      </div>

      <AssignedDocsPanel
        individualId={individualId}
        hideIdentity
        hideRenewals
      />
      </fieldset>
    </div>
  );
}

function DelegationBlock({
  title,
  delegationStatus,
  enabled,
  discontinueTitle,
  discontinueFileId,
  canDiscontinue,
  onOpen,
  onViewForm,
  onDiscontinue,
}: {
  title: string;
  /** Canonical delegation status (src/data/delegationStatus) — same label as the RN forms. */
  delegationStatus: DelegationStatus;
  enabled: boolean;
  discontinueTitle: string | null;
  discontinueFileId: string | null;
  canDiscontinue: boolean;
  onOpen: (mode: "download" | "print") => void;
  /** LIFEPATH-P3: open the delegation form detail. */
  onViewForm: () => void;
  onDiscontinue: (title: string, file: File) => void;
}) {
  const [titleDraft, setTitleDraft] = useState("");
  const [file, setFile] = useState<File | undefined>();
  return (
    <article className="obligation-card">
      <header>
        <span className="kind-pill delegation">delegation</span>
        <h3>{title}</h3>
        <Badge status={delegationStatusLabel(delegationStatus)} />
      </header>
      {discontinueFileId && (
        <p>
          <FileText size={14} /> {discontinueTitle || "Discontinuation order"} on
          file
        </p>
      )}
      <div className="chart-actions">
        {/* LIFEPATH-P3: entry point to the exact/improved delegation form. */}
        <button className="button" onClick={onViewForm}>
          <FileText size={16} /> Open form
        </button>
        {discontinueFileId && (
          <>
            <button className="button" onClick={() => onOpen("download")}>
              <Download size={16} /> Download order
            </button>
            <button className="button" onClick={() => onOpen("print")}>
              <Printer size={16} /> Print order
            </button>
          </>
        )}
      </div>
      {enabled && canDiscontinue && (
        <form
          className="renewal-upload"
          onSubmit={(e) => {
            e.preventDefault();
            if (file) onDiscontinue(titleDraft || file.name, file);
          }}
        >
          <label>
            Discontinuation order title
            <input
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              placeholder="Physician discontinue order"
            />
          </label>
          <label>
            File
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
          <button className="button" type="submit" disabled={!file}>
            Upload order and turn off
          </button>
        </form>
      )}
    </article>
  );
}

function RenewalUpload({
  defaultTitle,
  onUpload,
}: {
  defaultTitle: string;
  /** `renewal` is set only when the uploader explicitly marks the
   * upload as a completed renewal — otherwise the file is evidence and
   * the requirement's due date is left alone. */
  onUpload: (
    evidenceKind: ClinicalEvidenceKind,
    documentTitle: string,
    file?: File,
    renewal?: { completedOn: string },
  ) => void;
}) {
  const [kind, setKind] = useState<ClinicalEvidenceKind>("consultation");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | undefined>();
  const [renewing, setRenewing] = useState(false);
  const [completedOn, setCompletedOn] = useState(todayIso());
  return (
    <form
      className="renewal-upload"
      onSubmit={(e) => {
        e.preventDefault();
        onUpload(
          kind,
          title || file?.name || defaultTitle,
          file,
          renewing ? { completedOn } : undefined,
        );
      }}
    >
      <label>
        Evidence type
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as ClinicalEvidenceKind)}
        >
          {EVIDENCE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Document title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Consultation note, doctor's notes, or PDF"
        />
      </label>
      <label>
        File
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
          onChange={(e) => {
            const next = e.target.files?.[0];
            setFile(next);
            if (next && !title) setTitle(next.name);
          }}
        />
      </label>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={renewing}
          onChange={(e) => setRenewing(e.target.checked)}
        />
        This is a new completed exam — renew the due date
      </label>
      {renewing && (
        <label>
          Date completed
          <input
            type="date"
            required
            max={todayIso()}
            value={completedOn}
            onChange={(e) => setCompletedOn(e.target.value)}
          />
        </label>
      )}
      <p className="stack-help" style={{ margin: 0 }}>
        {renewing
          ? "The date done becomes the date completed and the next due date moves 12 months after it."
          : "Filed as evidence for the current requirement — the due date and status stay as they are."}
      </p>
      <button className="button primary" type="submit">
        {renewing ? "Upload and renew" : "Upload file"}
      </button>
    </form>
  );
}

// Re-exported for existing importers (tests); the form lives in its own module.
export { DeliveryForm };
