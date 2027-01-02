import { OPERATOR_PAGES } from "../features/operator/operatorNav";
import type { Status } from "../domain";
import type { SessionUser } from "./types";
import {
  ROLE_TEMPLATE_BY_KEY,
  canReadAsAuditor,
  canSeeShiftNotes,
  canViewStaffAsProgramManager,
  canViewHouseCard,
  canViewMedicationOrders,
  canUseMessaging,
  hasPermission,
  isRoleKey,
  type PermissionKey,
} from "./permissions";
import { canSeeAppointments } from "./appointments";
import { canViewGerReports } from "./ger";
import { canSeeControlledCounts } from "./controlledCounts";
import { centralTodayIso } from "./menuRecords";
import { roleDashboardKind } from "./dashboard";

const MS_PER_DAY = 86400000;

export function startOfDay(isoDate: string) {
  return Date.parse(`${isoDate.slice(0, 10)}T00:00:00`);
}

export function todayStamp(now = new Date()) {
  // The agency day (America/Chicago), never the device-local day — every
  // status judgment that defaults to "today" reads the Central calendar.
  return centralTodayIso(now);
}

export function computeRequirementStatus(
  dueOn: string,
  category: string,
  now = new Date(),
): Status {
  const days = (startOfDay(dueOn) - startOfDay(todayStamp(now))) / MS_PER_DAY;
  if (days < 0) {
    return /delegat/i.test(category) ? "Expired" : "Overdue";
  }
  if (days <= 7) return "Due soon";
  return "Upcoming";
}

export function isPrivileged(role: string) {
  return (
    role === "administrator" ||
    role === "manager"
  );
}

export function isAgencyAdmin(role: string) {
  return role === "administrator";
}

export function can(session: SessionUser, key: PermissionKey) {
  return hasPermission(session, key);
}

/** Nav and page gates. Care records stay hidden from HR even if they guess a URL. */
export function pageVisible(session: SessionUser, page: string) {
  // The platform owner runs Complyrer, not a home: operator pages only.
  if (session.platformAdmin && !OPERATOR_PAGES.includes(page)) return false;
  // QA-AUDIT (2026-09-14): DSPs get no Overview dashboard.
  if (page === "Consents") return can(session, "individuals.view") && ["house_manager", "program_manager", "nurse", "auditor", "dsp", "administrator"].includes(session.roleKey);
  if (page === "Overview") return session.roleKey !== "dsp";
  // Role dashboards (2026-12-07): a separate page beside the Overview, for
  // the roles that have one (roleDashboardKind).
  if (page === "Dashboard") return roleDashboardKind(session) !== null;
  // The scores guide explains every score to every role (2026-12-10).
  if (page === "Settings" || page === "Sites & programs" || page === "Help" || page === "Scores guide") {
    return true;
  }
  // Site detail is a drill-down, not a nav destination: always "visible" as a
  // page; the component itself enforces per-site access (canAccessSite), so
  // HMs land on their own homes and no one else's.
  if (page === "Site detail") {
    return true;
  }
  // T663: one event report (GER), opened from a notice or its link. Which
  // reports a person may read is the event report API's call.
  if (page === "Event report") return canViewGerReports(session);
  // D62: Intake is the intake.save_draft / intake.activate capabilities
  // (role default or per-person grant) — not a role list.
  if (page === "Intake") {
    return hasPermission(session, "intake.save_draft") || hasPermission(session, "intake.activate");
  }
  if (page === "Individuals" || page === "Requirements" || page === "Individual chart") {
    return can(session, "individuals.view");
  }
  if (page === "Appointments") {
    return can(session, "individuals.view") && canSeeAppointments(session.roleKey);
  }
  if (page === "Staff") {
    return (
      can(session, "hr.view_staff") ||
      can(session, "members.invite") ||
      can(session, "members.assign_roles") ||
      // PM-STAFF-NAV (wave 7U-2): the program manager's path — keyed on the
      // team/reset keys its template actually holds. AUDITOR-NAV (wave 7U):
      // read-only roster view for the auditor. Every member-admin control
      // on the page stays keyed on the members.* keys above.
      canViewStaffAsProgramManager(session) ||
      canReadAsAuditor(session)
    );
  }
  if (page === "Documents") return can(session, "documents.view");
  // Issue #80: the site-detail "Shift notes" tab mirrors chart visibility.
  if (page === "ShiftNotes") return canSeeShiftNotes(session.roleKey);
  // AUDITOR-NAV (wave 7U): the approve/write path stays requirements.approve;
  // the auditor reads the queue read-only (drawer actions stay canManage-gated).
  if (page === "Review queue")
    return can(session, "requirements.approve") || canReadAsAuditor(session);
  if (page === "Audit center" || page === "Audit Me") return can(session, "audit.read");
  if (page === "Acknowledgments") {
    return (
      can(session, "acknowledgments.manage") ||
      can(session, "acknowledgments.sign_own") ||
      can(session, "audit.read")
    );
  }
  if (page === "Platform" || page === "Agencies") return Boolean(session.platformAdmin);
  if (page === "Activity log") {
    // DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31): workspace
    // activity rows carry no actor, so the log cannot be narrowed to a
    // DSP's own activity honestly — DSPs do not get the surface at
    // all (nav hidden and direct navigation refused, like every other
    // pageVisible gate).
    if (session.roleKey === "dsp") return false;
    // PAYROLL-INTEGRITY (T110): activity.read opens the workforce slice of
    // the log (HR by default; grantable per person). The rows themselves
    // are filtered by the audit_events select policies, not by this gate.
    return (
      can(session, "audit.read") ||
      can(session, "individuals.view") ||
      can(session, "activity.read")
    );
  }
  // HR-ROLES (2026-09-13): editing role templates is roles.manage, separate
  // from assigning roles to people (members.assign_roles).
  if (page === "Roles & access") return can(session, "roles.manage");
  // LIFEPATH-P2-PAGEVIS (training engine)
  // AUDITOR-NAV (wave 7U): + the auditor's read path (roster renders
  // read-only; assign/waive/edit stay keyed on hr.view_staff and role lists).
  if (page === "Training")
    return (
      can(session, "hr.view_staff") ||
      can(session, "acknowledgments.sign_own") ||
      canReadAsAuditor(session)
    );
  // LIFEPATH-P3-PAGEVIS (delegation forms)
  // AUDITOR-NAV (wave 7U): the stored auditor template carries isp.view, not
  // clinical.view — the auditor read path keeps Delegations reachable either
  // way; create/sign/activate stay keyed on their own gates.
  if (page === "Delegations")
    return can(session, "clinical.view") || canReadAsAuditor(session);
  // LIFEPATH-P4-PAGEVIS (certificates)
  // AUDITOR-NAV (wave 7U): + the auditor's read path (add/edit/delete stay
  // keyed on certificates.manage in the page and both APIs).
  if (page === "Certificates") {
    return (
      can(session, "certificates.manage") ||
      can(session, "hr.view_staff") ||
      canReadAsAuditor(session)
    );
  }
  // LIFEPATH-P5-PAGEVIS (HM weekly checklist)
  if (page === "Weekly checklist") {
    return (
      session.roleKey === "house_manager" ||
      isAgencyAdmin(session.role) ||
      Boolean(session.platformAdmin)
    );
  }
  if (page === "Checklist assignments") {
    return (
      session.roleKey === "program_manager" ||
      isAgencyAdmin(session.role) ||
      Boolean(session.platformAdmin)
    );
  }
  // LIFEPATH-P6-PAGEVIS (med supply forecast)
  if (page === "Supply forecast") return can(session, "individuals.view");
  if (page === "Controlled counts") return canSeeControlledCounts(session.roleKey);
  // Medication orders worklist + expiring report (orders / reconciliation).
  if (page === "Medication orders") return canViewMedicationOrders(session.roleKey);
  // LIFEPATH-P8-PAGEVIS (recognition): every role sees the winners surface.
  if (page === "Recognition") return can(session, "recognition.view_winners");
  if (page === "Mileage") return can(session, "mileage.manage");
  // HOUSE CARD: the per-home petty cash ledger. Role-list gate (nurses
  // never see the tab); site scope is enforced by the API layer.
  if (page === "House Card") return canViewHouseCard(session.roleKey);
  // SCHEDULING-TAB (2026-10-28): the Scheduling tab carries the Right Now
  // strip and the house coverage board — the strip's own audience: house
  // managers, program managers, agency administrators. No one else gains it.
  if (page === "Scheduling") {
    return ["house_manager", "program_manager", "administrator"].includes(
      session.roleKey,
    );
  }
  // HR-EMPLOYEE-HUB-PAGEVIS (2026-09-16): the Employee Hub is reachable by
  // everyone with hub.access; each tab is permission-gated in-app.
  if (page === "Employee Hub") return can(session, "hub.access");
  // MESSAGING: staff-to-staff communication, not a compliance surface —
  // auditors are excluded by design even if a role map is misconfigured
  // (canUseMessaging enforces both the permission and the role).
  if (page === "Messages") return canUseMessaging(session);
  // PCSP-DOCUMENTS-PAGEVIS (AI document ingestion). `documents.review` is
  // owned by the backend workstream — referenced by string until merged.
  if (page === "Document upload") return can(session, "documents.upload");
  if (page === "Extraction review")
    return can(session, "documents.review" as PermissionKey);
  if (page === "AI settings") return Boolean(session.platformAdmin);
  // QA-AUDIT (2026-09-14): QA Review is reachable by auditors, PMs, HMs, and
  // anyone with audit access; every scoring/finalize/dispute action is
  // permission-gated behind qa.audit / qa.dispute / qa.schedule.
  if (page === "QA Review")
    return (
      can(session, "qa.audit") ||
      can(session, "qa.dispute") ||
      can(session, "qa.schedule") ||
      can(session, "audit.read")
    );
  // Report Library: the catalog is a management/audit surface. Keep this
  // list in sync with REPORT_LIBRARY_ROLES in features/reports/reportLibrary
  // (reportLibrary.test.ts asserts they agree for every role).
  if (page === "Report Library")
    return [
      "administrator",
      "program_manager",
      "house_manager",
      "nurse",
      "auditor",
    ].includes(session.roleKey);
  return ["PCSP acknowledgments", "Nursing delegations", "Equipment checks", "Behavior plan training", "Emergency drills", "Required forms"].includes(page) && can(session, "individuals.view");
}

/**
 * QA-AUDIT (2026-09-14): canonical nav page order. `defaultLandingPage` is the
 * first page in this order the session can see — used as the safe redirect
 * target when a requested page is invisible (e.g. a DSP, who gets no Overview
 * dashboard, always lands on the first page they can actually open).
 */
export const CANONICAL_PAGE_ORDER = [
  "Overview",
  "Dashboard",
  "Scheduling",
  "Platform",
  "Agencies",
  "Individuals",
  "Appointments",
  "Sites & programs",
  "Intake",
  "Staff",
  "Roles & access",
  "Requirements",
  "Documents",
  "Review queue",
  "Audit center",
  "Audit Me",
  "Acknowledgments",
  "Activity log",
  "AI settings",
  "Training",
  "Delegations",
  "Certificates",
  "Weekly checklist",
  "Checklist assignments",
  "Supply forecast",
  "Controlled counts",
  "Medication orders",
  "Mileage",
  "QA Review",
  "Report Library",
  "Recognition",
  "Settings",
  "Employee Hub",
  "Messages",
] as const;

export function defaultLandingPage(session: SessionUser): string {
  for (const page of CANONICAL_PAGE_ORDER) {
    if (pageVisible(session, page)) return page;
  }
  return "Overview";
}

export function roleLabel(role: string, jobTitle?: string) {
  if (isRoleKey(role)) return ROLE_TEMPLATE_BY_KEY[role].name;
  if (role === "manager") return ROLE_TEMPLATE_BY_KEY.house_manager.name;
  if (role === "administrator") return ROLE_TEMPLATE_BY_KEY.administrator.name;
  return jobTitle || ROLE_TEMPLATE_BY_KEY.dsp.name;
}

/**
 * What the app calls the signed-in person's role, on every surface that names
 * it. A job title is what HR typed for the person, not the role they hold.
 */
export function sessionRoleLabel(session: Pick<SessionUser, "roleKey" | "jobTitle" | "platformAdmin">) {
  return session.platformAdmin ? "Platform operator" : roleLabel(session.roleKey, session.jobTitle);
}

export function reviewStatusLabel(
  status: "pending_review" | "active" | "archived",
) {
  if (status === "pending_review") return "Pending review";
  if (status === "active") return "Active";
  return "Archived";
}

export function requirementStatusFromDb(status: string): Status {
  const map: Record<string, Status> = {
    pending_review: "Pending review",
    compliant: "Compliant",
    due_soon: "Due soon",
    overdue: "Overdue",
    expired: "Expired",
    upcoming: "Upcoming",
  };
  return map[status] ?? (status as Status);
}

export function requirementStatusToDb(status: Status) {
  const map: Record<Status, string> = {
    "Pending review": "pending_review",
    Compliant: "compliant",
    "Due soon": "due_soon",
    Overdue: "overdue",
    Expired: "expired",
    Upcoming: "upcoming",
  };
  return map[status];
}
