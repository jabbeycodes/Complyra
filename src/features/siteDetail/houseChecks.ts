/**
 * Issue #98 — what stands behind a house's status tiles. One set of rules
 * for the house page and the Overview's comparison of houses, so the two
 * never disagree. Pure; the reads are in useHouseChecks.ts.
 *
 * A check that is still being read, or could not be read, says so. It is
 * never shown as zero or as all clear.
 */
import { personLabelById, type LabelPerson } from "../../components/personLabel";
import { canOverseeTraining, canSeeMeds } from "../../data/chart";
import { supplyAlertDetail } from "../../data/medInventory";
import {
  DRILL_LABELS, drillComplete, drillsForMonth, monthDueOn, monthKeyFrom, monthLabel, monthlyTone,
  SAFETY_LINE_DEFS, safetyComplete, type MonthlyDueSettings, type MonthlyWorkspace,
} from "../../data/monthlyChecks";
import { canReadAsAuditor, canSeeShiftNotes, canViewTrainingRoster, hasPermission } from "../../data/permissions";
import { QA_ITEM_BY_ID, type QaAuditItemState } from "../../data/qaAudit";
import type { SiteShiftNoteView } from "../../data/shiftNotes";
import { can, pageVisible } from "../../data/status";
import type { ExpiringCertificate, MedSupplyStatus, SessionUser, StaffClearanceRow } from "../../data/types";
import { formatDate } from "../../components";
import { canSeeSiteChecklists, canSeeSiteDrills, type SiteDetailTabId } from "./siteTabs";

export const CERTIFICATE_DAYS = 60;
/** getSiteShiftNotes returns this many at most, newest first. */
export const NOTES_READ_LIMIT = 100;

export type HouseCheckKind = "drills" | "safety" | "training" | "certificates" | "supply" | "notes" | "disputes";

export interface DetailRow {
  id: string;
  title: string;
  detail?: string;
  status?: string;
  /** Opens this person's chart. */
  individualId?: string;
}

/** What a tile opens: the records behind its number. */
export interface HouseDetail {
  title: string;
  rows: DetailRow[];
  /** Said when there are no rows. */
  empty: string;
  note?: string;
  /** The tab on the house page that holds the full record. */
  tab?: SiteDetailTabId;
}

export interface HouseCheck extends HouseDetail {
  kind: HouseCheckKind;
  label: string;
  value: string;
  sub: string;
  /** A Badge status, in words. */
  status: "On track" | "Due soon" | "Overdue" | "Needs attention" | "Loading" | "Unavailable";
}

/** A read: undefined while it runs. */
export type HouseRead<T> = T | "failed" | undefined;
export interface HouseReads {
  training?: HouseRead<StaffClearanceRow[]>;
  certificates?: HouseRead<ExpiringCertificate[]>;
  supply?: HouseRead<MedSupplyStatus>;
  notes?: HouseRead<SiteShiftNoteView[]>;
  disputes?: HouseRead<{ audit: string; item: QaAuditItemState }[]>;
}

/** Each check follows the gate of the page or read behind it, so a tile never shows more than they would. */
export function visibleHouseChecks(session: SessionUser): HouseCheckKind[] {
  const trainingTab = pageVisible(session, "Training") || pageVisible(session, "Delegations");
  const gates: [HouseCheckKind, boolean][] = [
    ["drills", canSeeSiteDrills(session)],
    ["safety", canSeeSiteChecklists(session)],
    ["training", trainingTab && (canViewTrainingRoster(session) || canOverseeTraining(session.roleKey))],
    ["certificates", trainingTab && (hasPermission(session, "certificates.manage") || hasPermission(session, "hr.view_staff") || canReadAsAuditor(session))],
    ["supply", pageVisible(session, "Supply forecast") && canSeeMeds(session.roleKey)],
    ["notes", pageVisible(session, "ShiftNotes") && canSeeShiftNotes(session.roleKey)],
    ["disputes", can(session, "audit.read") || can(session, "qa.audit") || can(session, "audit.export")],
  ];
  return gates.filter(([, open]) => open).map(([kind]) => kind);
}

const LABELS: Record<HouseCheckKind, { label: string; title: string; tab: SiteDetailTabId }> = {
  drills: { label: "Emergency drills", title: "Emergency drills this month", tab: "checklists" },
  safety: { label: "Home safety report", title: "Home safety report this month", tab: "checklists" },
  training: { label: "Cleared for in-ratio", title: "Training and in-ratio clearance", tab: "training" },
  certificates: { label: "Certificates", title: `Certificates expired or expiring in ${CERTIFICATE_DAYS} days`, tab: "training" },
  supply: { label: "Medication supply", title: "Medication supply", tab: "medications" },
  notes: { label: "Shift notes", title: "Shift notes this month", tab: "shiftnotes" },
  disputes: { label: "QA disputes", title: "QA findings under dispute", tab: "audits" },
};

const MONTHLY_STATUS = { current: "On track", due_soon: "Due soon", overdue: "Overdue" } as const;

export function houseChecks(input: {
  kinds: HouseCheckKind[];
  siteId: string;
  today: string;
  monthly: MonthlyWorkspace;
  deadlines: MonthlyDueSettings;
  /** Who lives here, and everyone whose name might be shared. */
  individuals: LabelPerson[];
  staff: readonly LabelPerson[];
  reads: HouseReads;
}): HouseCheck[] {
  const { siteId, today, monthly, deadlines, individuals, staff, reads } = input;
  const month = monthKeyFrom(today);
  const person = (id: string, name: string) => personLabelById(id, name, individuals);

  const made: Record<HouseCheckKind, () => Omit<HouseCheck, "kind" | "label" | "title" | "tab"> | "failed" | undefined> = {
    drills: () => {
      const rows = drillsForMonth(month).map((type) => {
        const all = monthly.drills.filter((row) => row.siteId === siteId && row.monthKey === month && row.drillType === type);
        const row = all.find(drillComplete) ?? all[0];
        const done = Boolean(row && drillComplete(row));
        return {
          id: type,
          done,
          title: `${DRILL_LABELS[type] ?? type} drill`,
          detail: done ? `Done ${formatDate(row!.date!)}` : row?.date ? `Started ${formatDate(row.date)}, not finished` : "Not recorded",
          status: done ? "Complete" : MONTHLY_STATUS[monthlyTone(false, today, month, deadlines.drillDay)],
        };
      });
      const done = rows.filter((row) => row.done).length;
      return {
        value: `${done} of ${rows.length}`,
        sub: `${monthLabel(month)} · due ${formatDate(monthDueOn(month, deadlines.drillDay))}`,
        status: MONTHLY_STATUS[monthlyTone(done === rows.length, today, month, deadlines.drillDay)],
        rows,
        empty: "No drills are due this month.",
      };
    },
    safety: () => {
      const report = monthly.safetyReports.find((row) => row.siteId === siteId && row.monthKey === month);
      const left = SAFETY_LINE_DEFS.filter((def) => {
        const line = report?.lines.find((row) => row.key === def.key);
        return !(line?.dateChecked && line.checkedBy);
      });
      const complete = Boolean(report && safetyComplete(report));
      const checked = SAFETY_LINE_DEFS.length - left.length;
      const status = MONTHLY_STATUS[monthlyTone(complete, today, month, deadlines.safetyDay)];
      return {
        value: complete ? "Complete" : checked ? `${checked} of ${SAFETY_LINE_DEFS.length}` : "Not started",
        sub: `${monthLabel(month)} · due ${formatDate(monthDueOn(month, deadlines.safetyDay))}`,
        status,
        rows: left.map((def) => ({ id: def.key, title: def.title, detail: "Not checked yet", status })),
        empty: "Every line is checked this month.",
      };
    },
    training: () => {
      if (!Array.isArray(reads.training)) return reads.training;
      const rows = [...reads.training].sort((a, b) => Number(a.clearedForInRatio) - Number(b.clearedForInRatio) || a.fullName.localeCompare(b.fullName));
      const cleared = rows.filter((row) => row.clearedForInRatio).length;
      const overdue = rows.some((row) => row.overdueCount > 0);
      return {
        value: rows.length ? `${cleared} of ${rows.length}` : "No staff",
        sub: overdue ? "Training overdue" : cleared < rows.length ? `${rows.length - cleared} not cleared` : "Staff at this house",
        status: overdue ? "Overdue" : cleared < rows.length ? "Needs attention" : "On track",
        rows: rows.map((row) => ({
          id: row.userId,
          title: personLabelById(row.userId, row.fullName, staff),
          detail: [
            row.clearedForInRatio ? "Cleared for in-ratio" : row.gateReasons.join("; ") || "Not cleared for in-ratio",
            row.overdueCount ? `${row.overdueCount} overdue` : "",
          ].filter(Boolean).join(" · "),
          status: row.overdueCount ? "Overdue" : row.clearedForInRatio ? "Complete" : "Needs attention",
        })),
        empty: "No staff are assigned to this house.",
      };
    },
    certificates: () => {
      if (!Array.isArray(reads.certificates)) return reads.certificates;
      const rows = [...reads.certificates].sort((a, b) => a.daysRemaining - b.daysRemaining);
      const expired = rows.filter((row) => row.daysRemaining < 0).length;
      return {
        value: String(rows.length),
        sub: expired ? `${expired} expired` : `Expiring in ${CERTIFICATE_DAYS} days`,
        status: expired ? "Overdue" : rows.length ? "Due soon" : "On track",
        rows: rows.map((row) => ({
          id: row.id,
          title: `${personLabelById(row.userId, row.staffName, staff)} · ${row.certName}`,
          detail: `${row.daysRemaining < 0 ? "Expired" : "Expires"} ${formatDate(row.expiresOn)}`,
          status: row.daysRemaining < 0 ? "Overdue" : "Due soon",
        })),
        empty: `No certificate at this house is expired or expires in the next ${CERTIFICATE_DAYS} days.`,
      };
    },
    supply: () => {
      const supply = reads.supply;
      if (!supply || supply === "failed") return supply;
      const rows = [...supply.alerts, ...supply.needsCount];
      const urgent = supply.criticalCount + supply.outCount > 0;
      return {
        value: rows.length ? `${rows.length} to check` : !supply.allClear ? "Needs review" : supply.totalMeds ? "Stocked" : "No medications",
        sub: supply.needsCount.length ? `${supply.needsCount.length} need a count` : !rows.length && !supply.allClear ? "Counts unavailable" : `Checked ${formatDate(supply.checkedOn)}`,
        status: urgent ? "Overdue" : rows.length || !supply.allClear ? "Needs attention" : "On track",
        note: !supply.allClear ? supply.summary : undefined,
        rows: rows.map((row) => ({
          id: row.id,
          title: `${person(row.individualId, individuals.find((one) => one.id === row.individualId)?.name ?? "Individual")} · ${row.medicationName}`,
          detail: [row.strength, supplyAlertDetail(row)].filter(Boolean).join(" · "),
          status: row.status === "low" ? "Due soon" : "Needs attention",
          individualId: row.individualId,
        })),
        empty: !supply.allClear ? "Some medication counts could not be verified. Open the medication record." : supply.totalMeds ? "Every medication at this house is counted and in stock." : "No medications are recorded at this house.",
      };
    },
    notes: () => {
      if (!Array.isArray(reads.notes)) return reads.notes;
      const here = reads.notes.filter((row) => row.noteDate.startsWith(month));
      // The read stops at its limit: past it, a person with no note here may still have one.
      const cut = reads.notes.length >= NOTES_READ_LIMIT && here.length === reads.notes.length;
      const counts = new Map<string, number>();
      for (const row of here) counts.set(row.individualId, (counts.get(row.individualId) ?? 0) + 1);
      const without = individuals.filter((one) => !counts.has(one.id)).length;
      const rows = individuals.map((one) => {
        const count = counts.get(one.id) ?? 0;
        return {
          id: one.id,
          count,
          title: person(one.id, one.name),
          detail: count
            ? `${count} ${count === 1 ? "note" : "notes"}, latest ${formatDate(here.find((row) => row.individualId === one.id)!.noteDate)}`
            : cut ? `None in the newest ${NOTES_READ_LIMIT} notes` : "No notes this month",
          status: count ? "Complete" : cut ? undefined : "Needs attention",
          individualId: one.id,
        };
      }).sort((a, b) => a.count - b.count);
      return {
        value: cut ? `${here.length} or more` : String(here.length),
        sub: !individuals.length ? monthLabel(month) : without && cut ? `${without} ${without === 1 ? "Individual is" : "Individuals are"} not seen in the newest ${NOTES_READ_LIMIT} notes` : without ? `${without} ${without === 1 ? "Individual has" : "Individuals have"} none` : monthLabel(month),
        status: without ? "Needs attention" : "On track",
        rows,
        empty: "No one is placed at this house.",
      };
    },
    disputes: () => {
      if (!Array.isArray(reads.disputes)) return reads.disputes;
      return {
        value: String(reads.disputes.length),
        sub: "Waiting for the auditor",
        status: reads.disputes.length ? "Needs attention" : "On track",
        rows: reads.disputes.map(({ audit, item }) => ({
          id: `${audit}-${item.key}`,
          title: [item.individualName, QA_ITEM_BY_ID[item.itemId]?.text ?? item.itemId].filter(Boolean).join(" · "),
          detail: [
            audit,
            item.disputeRaisedByName ? `raised by ${item.disputeRaisedByName}` : "",
            item.disputeNote ?? "",
          ].filter(Boolean).join(" · "),
          status: "Needs attention",
        })),
        empty: "No finding in the latest QA reviews is under dispute.",
      };
    },
  };

  return input.kinds.map((kind) => {
    const check = made[kind]();
    const named = { kind, ...LABELS[kind] };
    if (check === undefined) {
      return { ...named, value: "Loading…", sub: "", status: "Loading", rows: [], empty: "Still loading." };
    }
    if (check === "failed") {
      return { ...named, value: "Unavailable", sub: "Could not load", status: "Unavailable", rows: [], empty: "This could not be loaded, so it is not known whether anything is due." };
    }
    return { ...named, ...check };
  });
}
