/**
 * T777: who owns an Individual's ISP admission and an event report's (GER)
 * follow-up, by name.
 *
 * The database holds every rule (20261224170000): private.can_own_ger,
 * private.can_own_admission, private.default_admission_owner and the triggers
 * that record and notify. This module is the same rules for the sample store,
 * plus the wording both screens share.
 */
import { formatGerDue } from "./ger";
import { ROLE_TEMPLATES } from "./permissions";
import { roleLabel } from "./status";
import type { Membership, StaffAssignment } from "./types";

export interface OwnerCandidate {
  userId: string;
  name: string;
  roleKey: string;
}

/** Mirrors public.ownership_assignments; ids and rows only ever get added. */
export interface OwnershipAssignment {
  id: string;
  agencyId: string;
  individualId: string;
  /** null: the ISP admission owner. Set: that report's follow-up. */
  gerReportId: string | null;
  /** null: the follow-up was put back to unassigned. */
  ownerUserId: string | null;
  ownerName: string;
  assignedByUserId: string | null;
  assignedByName: string;
  source: "default" | "picked";
  /** null: no notice was needed (their own pick, or cleared). */
  notifiedAt: string | null;
  createdAt: string;
}

export interface AdmissionOwnerView {
  owner: {
    userId: string | null;
    name: string;
    roleKey: string | null;
    /** false: they left, or their role no longer covers this. */
    canAct: boolean;
    source: "default" | "picked";
    assignedByUserId: string | null;
    assignedByName: string;
    assignedAt: string;
    notifiedAt: string | null;
  } | null;
  canAssign: boolean;
  /** The one person who fits, or null when it is ambiguous. */
  suggestedUserId: string | null;
  candidates: OwnerCandidate[];
}

export interface GerHandoffView {
  /** Who this viewer may assign; empty when they cannot. */
  candidates: OwnerCandidate[];
  admissionOwner: { userId: string; name: string } | null;
  assignments: {
    userId: string | null;
    name: string;
    assignedByName: string;
    assignedAt: string;
    notifiedAt: string | null;
  }[];
  notices: { reason: "submitted" | "overdue"; roleKey: string | null; name: string | null; sentAt: string }[];
}

// ───────────────────────────── Rules (sample store) ─────────────────────────

type Member = Pick<Membership, "agencyId" | "userId" | "roleKey" | "siteId" | "expiresOn">;
type Placement = Pick<StaffAssignment, "agencyId" | "userId" | "individualId" | "siteId" | "startsOn" | "endsOn">;

const isCurrent = (m: Member, today: string) => !m.expiresOn || m.expiresOn >= today;

function placedAt(m: Member, siteId: string, placements: readonly Placement[], today: string): boolean {
  return m.siteId === siteId || placements.some((a) =>
    a.agencyId === m.agencyId && a.userId === m.userId && !a.individualId && a.siteId === siteId &&
    a.startsOn <= today && (!a.endsOn || a.endsOn >= today));
}

export function canOwnGer(
  m: Member, siteId: string, holdsResolve: boolean, placements: readonly Placement[], today: string,
): boolean {
  if (!isCurrent(m, today) || !holdsResolve) return false;
  if (["administrator", "program_manager", "nurse"].includes(m.roleKey ?? "")) return true;
  return m.siteId === siteId || (m.roleKey === "house_manager" && placedAt(m, siteId, placements, today));
}

export function canOwnAdmission(m: Member, today: string): boolean {
  return isCurrent(m, today) && (m.roleKey === "administrator" || m.roleKey === "program_manager");
}

/** Who may name the owner. set_admission_owner checks the same two roles. */
export function canChooseAdmissionOwner(roleKey: string): boolean {
  return roleKey === "administrator" || roleKey === "program_manager";
}

/** The program manager placed at the home, or the agency's only one. Never a guess. */
export function defaultAdmissionOwner(
  members: readonly Member[], siteId: string, placements: readonly Placement[], today: string,
): string | null {
  const managers = members.filter((m) => m.roleKey === "program_manager" && isCurrent(m, today));
  const here = managers.filter((m) => placedAt(m, siteId, placements, today));
  if (here.length > 0) return here.length === 1 ? here[0].userId : null;
  return managers.length === 1 ? managers[0].userId : null;
}

// ───────────────────────────── Wording ─────────────────────────────

/** Also says where to look: this notice opens the chart at the owner card. */
export const ADMISSION_OWNER_SECTION = "chart-admission-owner";

export function admissionOwnerNotice(personName: string) {
  return {
    title: "You are the ISP admission owner",
    body: `${personName}: you are now responsible for getting the care plan (PCSP) and ISP in place.`,
  };
}

export function gerAssignedNotice(
  personName: string, report: { eventType: string; eventDate: string; resolutionDueOn: string | null },
) {
  return {
    title: "Event follow-up assigned to you",
    body: `${personName}: you now own the follow-up on the ${report.eventType} of ${report.eventDate}.` +
      (report.resolutionDueOn ? ` It is due ${report.resolutionDueOn}.` : ""),
  };
}

export function ownerOptionLabel(c: OwnerCandidate, admissionOwnerId?: string | null): string {
  return `${c.name} — ${roleLabel(c.roleKey)}${c.userId === admissionOwnerId ? " (ISP admission owner)" : ""}`;
}

/** "Told Dec 24, 5:21 AM." Someone who picks themself needs no notice. */
export function toldText(row: { notifiedAt: string | null; assignedAt: string }): string {
  return row.notifiedAt
    ? `Told ${formatGerDue(row.notifiedAt)}.`
    : `They took this on themself ${formatGerDue(row.assignedAt)}, so no notice was needed.`;
}

function audience(roleKey: string): string {
  const name = ROLE_TEMPLATES.find((role) => role.key === roleKey)?.name ?? roleLabel(roleKey);
  return `All ${name}s`;
}

/**
 * Who the app told about a report and when, oldest first. Notices of one kind
 * sent together read as one line.
 */
export function gerNoticeLines(view: Pick<GerHandoffView, "assignments" | "notices">): string[] {
  const rows: { at: string; text: string; who: string | null }[] = [];
  for (const n of view.notices) {
    const what = n.reason === "overdue" ? "Overdue notice" : "Submitted";
    const who = n.name ?? (n.roleKey ? audience(n.roleKey) : "A staff member");
    const at = formatGerDue(n.sentAt);
    const same = rows.find((row) => row.who !== null && row.text === what && formatGerDue(row.at) === at);
    if (same) {
      if (!same.who!.split(", ").includes(who)) same.who += `, ${who}`;
    } else rows.push({ at: n.sentAt, text: what, who });
  }
  for (const a of view.assignments) {
    const by = a.assignedByName ? ` by ${a.assignedByName}` : "";
    rows.push({
      at: a.assignedAt,
      who: null,
      text: !a.name
        ? `Put back to unassigned${by}, ${formatGerDue(a.assignedAt)}`
        : a.notifiedAt
          ? `Assigned${by}: ${a.name} told ${formatGerDue(a.notifiedAt)}`
          : `${a.name} took the follow-up, ${formatGerDue(a.assignedAt)}`,
    });
  }
  return rows
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((row) => (row.who === null ? row.text : `${row.text}: ${row.who} told ${formatGerDue(row.at)}`));
}

/** Who has a report, for a list row. A person who left counts as nobody. */
export function gerOwnerText(
  report: { assignedManagerUserId: string | null },
  workspace: { staff: { id: string; name: string }[]; deactivatedStaff?: { id: string; name: string }[] } | null | undefined,
): { assigned: boolean; text: string } {
  const id = report.assignedManagerUserId;
  if (!id) return { assigned: false, text: "Not assigned to anyone" };
  const left = workspace?.deactivatedStaff?.find((row) => row.id === id);
  if (left) return { assigned: false, text: `Not assigned: ${left.name} no longer works here` };
  return { assigned: true, text: `Assigned to ${workspace?.staff.find((row) => row.id === id)?.name ?? "a manager"}` };
}

// ───────────────────────────── Hosted rows ─────────────────────────────

type Json = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const orNull = (value: unknown) => (typeof value === "string" && value ? value : null);
const list = (value: unknown): Json[] => (Array.isArray(value) ? (value as Json[]) : []);
const candidateFrom = (row: Json): OwnerCandidate => ({
  userId: text(row.user_id), name: text(row.name), roleKey: text(row.role_key),
});

export function admissionOwnerFromRow(data: Json): AdmissionOwnerView {
  const owner = data.owner as Json | null;
  return {
    owner: owner
      ? {
          userId: orNull(owner.user_id),
          name: text(owner.name),
          roleKey: orNull(owner.role_key),
          canAct: owner.can_act === true,
          source: owner.source === "default" ? "default" : "picked",
          assignedByUserId: orNull(owner.assigned_by_user_id),
          assignedByName: text(owner.assigned_by_name),
          assignedAt: text(owner.assigned_at),
          notifiedAt: orNull(owner.notified_at),
        }
      : null,
    canAssign: data.can_assign === true,
    suggestedUserId: orNull(data.suggested_user_id),
    candidates: list(data.candidates).map(candidateFrom),
  };
}

export function gerHandoffFromRow(data: Json): GerHandoffView {
  const owner = data.admission_owner as Json | null;
  return {
    candidates: list(data.candidates).map(candidateFrom),
    admissionOwner: owner ? { userId: text(owner.user_id), name: text(owner.name) } : null,
    assignments: list(data.assignments).map((row) => ({
      userId: orNull(row.user_id),
      name: text(row.name),
      assignedByName: text(row.assigned_by_name),
      assignedAt: text(row.assigned_at),
      notifiedAt: orNull(row.notified_at),
    })),
    notices: list(data.notices).map((row) => ({
      reason: row.reason === "overdue" ? "overdue" : "submitted",
      roleKey: orNull(row.role_key),
      name: orNull(row.name),
      sentAt: text(row.sent_at),
    })),
  };
}
