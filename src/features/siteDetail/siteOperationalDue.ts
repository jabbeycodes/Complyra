import { drillScheduleYearSummary } from "../../data/drillSchedule";
import { deadlineMondayIso, deadlinePassed, weekRangeLabel } from "../../data/hmChecklist";
import { monthDueOn, monthKeyFrom, safetyComplete, type MonthlyDueSettings, type MonthlyWorkspace } from "../../data/monthlyChecks";
import type { QaAudit } from "../../data/qaAudit";
import type { HmWeeklyChecklist } from "../../data/types";

interface SiteOperationalDue {
  id: string;
  title: string;
  detail: string;
  overdue: boolean;
  tab: "checklists" | "audits";
}

export function siteOperationalDue({
  siteId, today, now, monthly, deadlines, checklists, audits, showSafety, showDrills,
}: {
  siteId: string;
  today: string;
  now: Date;
  monthly: MonthlyWorkspace;
  deadlines: MonthlyDueSettings;
  checklists: Pick<HmWeeklyChecklist, "id" | "siteId" | "weekOf" | "status" | "dueAt" | "late">[];
  audits: Pick<QaAudit, "id" | "siteId" | "status" | "year" | "quarter">[];
  showSafety: boolean;
  showDrills: boolean;
}): SiteOperationalDue[] {
  const currentMonth = monthKeyFrom(today);
  const items: SiteOperationalDue[] = [];
  for (const row of checklists) {
    if (row.siteId !== siteId || row.weekOf > today || (row.status !== "open" && row.status !== "overdue")) continue;
    const pastDeadline = row.dueAt
      ? Date.parse(row.dueAt) <= now.getTime()
      : today >= deadlineMondayIso(row.weekOf) && deadlinePassed(row.weekOf, now);
    items.push({
      id: row.id, title: "Weekly checklist", detail: weekRangeLabel(row.weekOf),
      overdue: row.status === "overdue" || Boolean(row.late) || pastDeadline,
      tab: "checklists",
    });
  }
  if (showSafety) {
    for (const row of monthly.safetyReports) {
      if (row.siteId !== siteId || row.monthKey > currentMonth || safetyComplete(row)) continue;
      const due = monthDueOn(row.monthKey, deadlines.safetyDay);
      items.push({
        id: row.id, title: "Home safety report", detail: `Due ${due}`, overdue: today > due, tab: "checklists",
      });
    }
  }
  if (showDrills) {
    const drills = monthly.drills.filter((row) => row.siteId === siteId);
    const trackedMonths = new Set([currentMonth, ...drills.map((row) => row.monthKey)]);
    for (const year of new Set([...trackedMonths].map((month) => Number(month.slice(0, 4))))) {
      for (const summary of drillScheduleYearSummary(year, drills)) {
        const month = `${year}-${String(summary.month.month).padStart(2, "0")}`;
        if (!trackedMonths.has(month) || month > currentMonth || summary.allComplete) continue;
        const due = monthDueOn(month, deadlines.drillDay);
        items.push({
          id: `drills:${month}`, title: "Emergency drills",
          detail: `${summary.required - summary.complete} remaining · Due ${due}`,
          overdue: today > due, tab: "checklists",
        });
      }
    }
  }
  for (const audit of audits) {
    if (audit.siteId !== siteId || audit.status === "finalized") continue;
    items.push({
      id: audit.id, title: "QA review",
      detail: `Q${audit.quarter} ${audit.year} · ${audit.status === "in_progress" ? "In progress" : "Draft"}`,
      overdue: false, tab: "audits",
    });
  }
  return items.sort((a, b) => Number(b.overdue) - Number(a.overdue));
}
