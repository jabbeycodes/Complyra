/**
 * T777: who owns an Individual's ISP admission and an event report's (GER)
 * follow-up, by name.
 *
 * The database holds every rule (20261224170000): private.can_own_ger,
 * private.can_own_admission, private.default_admission_owner and the triggers
 * that record and notify. This module is the same rules for the sample store,
 * plus the wording both screens share.
 */
import { GER_OWN_REPORT, formatGerDue, gerDeadlineNames, type GerDeadlineKind } from "./ger";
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
  notices: GerNotice[];
  /** Everyone but the reporter who can approve, and who can close. */
  approvers: OwnerCandidate[];
  closers: OwnerCandidate[];
  /** Whether this viewer may send the overdue notices now. */
  canNotify: boolean;
}

export interface GerNotice {
  reason: "submitted" | "overdue";
  /** The missed deadline an overdue notice was about. */
  kind: GerDeadlineKind | null;
  roleKey: string | null;
  name: string | null;
  sentAt: string;
}

/** An overdue notice in a list of reports. */
export type GerOverdueNotice = Omit<GerNotice, "reason"> & { gerId: string };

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
export function toldText(row: { notifiedAt: string | null; assignedAt: string }, agencyTimezone: string | null | undefined): string {
  return row.notifiedAt
    ? `Told ${formatGerDue(row.notifiedAt, agencyTimezone)}.`
    : `They took this on themself ${formatGerDue(row.assignedAt, agencyTimezone)}, so no notice was needed.`;
}

function audience(roleKey: string): string {
  const name = ROLE_TEMPLATES.find((role) => role.key === roleKey)?.name ?? roleLabel(roleKey);
  return `All ${name}s`;
}

const noticeName = (n: Pick<GerNotice, "name" | "roleKey">) =>
  n.name ?? (n.roleKey ? audience(n.roleKey) : "A staff member");

/**
 * Who the app told about a report and when, oldest first. Notices of one kind
 * sent together read as one line.
 */
export function gerNoticeLines(
  view: Pick<GerHandoffView, "assignments" | "notices">, agencyTimezone: string | null | undefined,
): string[] {
  const rows: { at: string; text: string; who: string | null }[] = [];
  for (const n of view.notices) {
    const what = n.reason === "overdue" ? "Overdue notice" : "Submitted";
    const who = noticeName(n);
    const at = formatGerDue(n.sentAt, agencyTimezone);
    const same = rows.find((row) => row.who !== null && row.text === what && formatGerDue(row.at, agencyTimezone) === at);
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
        ? `Put back to unassigned${by}, ${formatGerDue(a.assignedAt, agencyTimezone)}`
        : a.notifiedAt
          ? `Assigned${by}: ${a.name} told ${formatGerDue(a.notifiedAt, agencyTimezone)}`
          : `${a.name} took the follow-up, ${formatGerDue(a.assignedAt, agencyTimezone)}`,
    });
  }
  return rows
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((row) => (row.who === null ? row.text : `${row.text}: ${row.who} told ${formatGerDue(row.at, agencyTimezone)}`));
}

/** Why the reporter is not offered the decision, and who is. */
export function gerSomeoneElseText(people: readonly OwnerCandidate[], action: "approve" | "close"): string {
  return `${GER_OWN_REPORT[action]} ${gerWhoCanText(people, action)}`;
}

/** "Ann (Program Manager) or Bo (Nurse) can.", or what to do when nobody can. */
export function gerWhoCanText(people: readonly OwnerCandidate[], action: "approve" | "close"): string {
  if (people.length === 0) {
    return `No one else here can ${action} it yet. An administrator can give another person the administrator or program manager role in Staff, under Manage access.`;
  }
  const names = people.map((p) => `${p.name} (${roleLabel(p.roleKey)})`);
  return `${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`} can.`;
}

/**
 * Who was told about what is overdue now, and when. `complete` is false while
 * any of it has not been told to anyone.
 */
export function gerToldText(
  overdue: readonly GerDeadlineKind[],
  notices: readonly Pick<GerNotice, "kind" | "name" | "roleKey" | "sentAt">[],
  agencyTimezone: string | null | undefined,
): { complete: boolean; text: string } {
  if (overdue.length === 0) return { complete: true, text: "" };
  const about = notices.filter((n) => n.kind !== null && overdue.includes(n.kind));
  if (about.length === 0) return { complete: false, text: "Nobody has been notified yet" };
  const names = [...new Set(about.map(noticeName))];
  const latest = about.reduce((a, b) => (Date.parse(b.sentAt) > Date.parse(a.sentAt) ? b : a)).sentAt;
  const untold = overdue.filter((kind) => !about.some((n) => n.kind === kind));
  return {
    complete: untold.length === 0,
    text: `Notified: ${names.join(", ")}, ${formatGerDue(latest, agencyTimezone)}` +
      (untold.length ? `. Nobody has been notified yet about ${gerDeadlineNames(untold)}` : ""),
  };
}

/** The app's words for a missed deadline. Mirrors private.notify_ger_deadline. */
export function gerOverdueNotice(
  personName: string,
  report: { severity: string; eventType: string },
  kind: GerDeadlineKind,
  due: string,
  stuck: boolean,
) {
  const verb = { approve: "approve it", followUp: "work it", close: "close it" }[kind];
  const title = { approve: "Event approval overdue", followUp: "Event follow-up overdue", close: "Event not closed on time" }[kind];
  return {
    title: stuck ? `${title}: nobody else can ${verb}` : title,
    body: `${personName}: the ${report.severity} event report (${report.eventType}) was due ${due}.` +
      (stuck ? " Whoever reported an event cannot approve or close it. Give another person the administrator or program manager role so they can." : ""),
  };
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

const KINDS: Record<string, GerDeadlineKind> = { approve: "approve", follow_up: "followUp", due_date: "followUp", close: "close" };

export function gerOverdueNoticesFromRows(data: unknown): GerOverdueNotice[] {
  return list(data).map((row) => ({
    gerId: text(row.ger_id),
    kind: KINDS[text(row.kind)] ?? null,
    roleKey: orNull(row.role_key),
    name: orNull(row.name),
    sentAt: text(row.sent_at),
  }));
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
      kind: KINDS[text(row.kind)] ?? null,
      roleKey: orNull(row.role_key),
      name: orNull(row.name),
      sentAt: text(row.sent_at),
    })),
    approvers: list(data.approvers).map(candidateFrom),
    closers: list(data.closers).map(candidateFrom),
    canNotify: data.can_notify === true,
  };
}
