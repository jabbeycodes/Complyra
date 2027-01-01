/**
 * Notification engine — shared contract between edge functions, the client,
 * and tests (Workstream 1).
 *
 * The `notifications` table is written only server-side: edge functions call
 * the `notify-event` function with the service key and pass a
 * NotificationPayload-shaped body. `buildNotificationRow()` maps a payload
 * to the exact DB row shape (snake_case), so insert code on both sides stays
 * identical.
 *
 * Client-side, rows are only READ: useNotifications() fetches the current
 * member's rows and lets them mark notifications read. The client never
 * invents notifications — `queueClientNotifications()` only derives rows
 * from REAL local/hosted data (certificate expiries, med inventory
 * projections), and the app calls it sparingly; scheduler-driven events
 * belong to `notify-event`.
 */

export type NotificationType =
  | "password_reset"
  | "consent.packet_signed"
  | "consent.packet_outstanding"
  | "consent.missing"
  | "consent.expiring"
  | "care.review_overdue"
  | "screening.due_soon"
  | "screening.overdue"
  | "training.assigned"
  | "training.due_soon"
  | "training.overdue"
  | "training.submitted"
  | "training.returned"
  | "training.approved"
  | "training.reopened"
  | "certificate.expiring"
  | "certificate.expired"
  | "certificate.submitted"
  | "certificate.approved"
  | "certificate.rejected"
  | "med.low_stock"
  | "med.count_discrepancy"
  | "med.refusal_review"
  | "med.prn_followup"
  | "med.prn_frequency"
  | "med.late_recording"
  | "med.unrecorded"
  | "med.prn_repeat"
  | "med.order_expiring"
  | "med.order_expired"
  | "physician_order.due_soon"
  | "physician_order.overdue"
  | "physician_order.signature_pending"
  | "documentation.missing_note"
  | "accountability.warning"
  | "accountability.writeup"
  | "accountability.dispute"
  | "recognition.awarded"
  | "checklist.assigned"
  | "checklist.late"
  | "checklist.missed"
  | "checklist.submitted"
  | "rating.changed"
  | "review.changed"
  | "recognition.hm_winner"
  | "recognition.dsp_winner"
  | "delegation.review_ready"
  | "delegation.published"
  | "delegation.ack_overdue"
  | "delegation.unacknowledged"
  | "isp.renewal_soon"
  | "incident.followup"
  | "message.received"
  | "qa.dispute_raised"
  | "qa.dispute_resolved"
  | "qa.schedule_due"
  | "qa.schedule_overdue"
  | "hr.swap_requested"
  | "hr.swap_approved"
  | "hr.swap_denied"
  | "hr.punch_exception"
  | "hr.missed_punch_reported"
  | "hr.missed_punch_decided"
  | "hr.overtime_alert"
  | "hr.overtime_approaching"
  | "hr.time_off_requested"
  | "hr.time_off_decided"
  | "hr.time_off_cancelled"
  | "hr.leave_carryover"
  | "hr.leave_carryover_due"
  | "hr.open_shift_posted"
  | "hr.open_shift_bid"
  | "hr.open_shift_picked_up"
  | "hr.open_shift_approved"
  | "hr.open_shift_denied"
  | "hr.shift_scheduled"
  | "hr.shift_changed"
  | "hr.shift_cancelled"
  | "hr.shift_reminder"
  | "hr.shift_unpublished_soon"
  | "appointment.scheduled"
  | "appointment.changed"
  | "appointment.cancelled"
  | "appointment.reminder"
  | "candidate.submitted"
  | "cover_sheet.manager_requested"
  | "cover_sheet.completed"
  | "document.extraction_ready"
  | "document.extraction_approved"
  | "document.item_activated"
  | "document.requested"
  | "admission.owner_assigned";

export const NOTIFICATION_TYPES: NotificationType[] = [
  "password_reset",
  "consent.packet_signed", "consent.packet_outstanding", "consent.missing", "consent.expiring",
  "care.review_overdue", "screening.due_soon", "screening.overdue",
  "training.assigned",
  "training.due_soon",
  "training.overdue",
  "training.submitted",
  "training.returned",
  "training.approved",
  "training.reopened",
  "certificate.expiring",
  "certificate.expired",
  "certificate.submitted",
  "certificate.approved",
  "certificate.rejected",
  "med.low_stock",
  "med.count_discrepancy",
  "med.refusal_review",
  "med.prn_followup",
  "med.prn_frequency",
  "med.late_recording",
  "med.unrecorded",
  "med.prn_repeat",
  "med.order_expiring",
  "med.order_expired",
  "physician_order.due_soon",
  "physician_order.overdue",
  "physician_order.signature_pending",
  "documentation.missing_note",
  "accountability.warning",
  "accountability.writeup",
  "accountability.dispute",
  "recognition.awarded",
  "checklist.assigned",
  "checklist.late",
  "checklist.missed",
  "checklist.submitted",
  "rating.changed",
  "review.changed",
  "recognition.hm_winner",
  "recognition.dsp_winner",
  "delegation.review_ready",
  "delegation.published",
  "delegation.ack_overdue",
  "delegation.unacknowledged",
  "isp.renewal_soon",
  "incident.followup",
  "message.received",
  "qa.dispute_raised",
  "qa.dispute_resolved",
  "qa.schedule_due",
  "qa.schedule_overdue",
  "hr.swap_requested",
  "hr.swap_approved",
  "hr.swap_denied",
  "hr.punch_exception",
  "hr.missed_punch_reported",
  "hr.missed_punch_decided",
  "hr.overtime_alert",
  "hr.overtime_approaching",
  "hr.time_off_requested",
  "hr.time_off_decided",
  "hr.time_off_cancelled",
  "hr.leave_carryover",
  "hr.leave_carryover_due",
  "hr.open_shift_posted",
  "hr.open_shift_bid",
  "hr.open_shift_picked_up",
  "hr.open_shift_approved",
  "hr.open_shift_denied",
  "hr.shift_scheduled",
  "hr.shift_changed",
  "hr.shift_cancelled",
  "hr.shift_reminder",
  "hr.shift_unpublished_soon",
  "appointment.scheduled",
  "appointment.changed",
  "appointment.cancelled",
  "appointment.reminder",
  "candidate.submitted",
  "cover_sheet.manager_requested",
  "cover_sheet.completed",
  "document.extraction_ready",
  "document.extraction_approved",
  "document.item_activated",
  "document.requested",
  "admission.owner_assigned",
];

export function isNotificationType(value: unknown): value is NotificationType {
  return (
    typeof value === "string" &&
    (NOTIFICATION_TYPES as string[]).includes(value)
  );
}

/**
 * What an event source must describe to raise a notification. `agencyId` is
 * required (notifications are agency-scoped); exactly one of `userId` or
 * `roleKey` must be set — userId targets one member, roleKey broadcasts to
 * everyone holding that role (e.g. "house_manager").
 */
export interface NotificationPayload {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  deepLink: string;
  entityType?: string | null;
  entityId?: string | null;
  dedupeKey?: string | null;
}

/**
 * Map a payload to the DB row shape (snake_case columns). Omits optional
 * columns entirely when unset so inserts only carry what the event provided.
 */
export function buildNotificationRow(
  payload: NotificationPayload,
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    agency_id: payload.agencyId,
    user_id: payload.userId ?? null,
    role_key: payload.roleKey ?? null,
    type: payload.type,
    title: payload.title,
    body: payload.body,
    deep_link: payload.deepLink,
    read_at: null,
  };
  if (payload.entityType != null && payload.entityType !== "") {
    row.entity_type = payload.entityType;
  }
  if (payload.entityId != null && payload.entityId !== "") {
    row.entity_id = payload.entityId;
  }
  if (payload.dedupeKey != null && payload.dedupeKey !== "") {
    row.dedupe_key = payload.dedupeKey;
  }
  return row;
}

/** One delivery attempt — dedupe_key present and unique per event. */
export function dedupeKeyFor(
  type: NotificationType,
  ...parts: Array<string | number>
): string {
  return [type, ...parts.map(String)].join(":");
}

/** Deep links must start with `/` and never contain a hostname. */
export function isWellFormedDeepLink(deepLink: string): boolean {
  if (typeof deepLink !== "string") return false;
  if (!deepLink.startsWith("/")) return false;
  return !deepLink.startsWith("//") && !/[\\\s\u0000-\u001f]/.test(deepLink) && !deepLink.includes("://");
}

/**
 * T591: a message notification opens its conversation, not the inbox
 * overview. Rows stored before this carry the bare `/messages` link; the
 * bell falls back to their entity id (entity_type "message_thread").
 */
export function messageThreadDeepLink(threadId: string): string {
  return `/messages/${encodeURIComponent(threadId)}`;
}

/** A missing Shift note opens that person's chart at the notes. */
export function shiftNoteDeepLink(individualId: string): string {
  return `/plans/${encodeURIComponent(individualId)}#chart-shift-notes`;
}

export function notificationPage(link: string): string | null {
  if (!isWellFormedDeepLink(link)) return null;
  const path = link.split(/[?#]/)[0];
  if (/^\/training(?:\/|$)/.test(path)) return "Training";
  if (/^\/certificates(?:\/|$)/.test(path)) return "Certificates";
  if (/^\/consents(?:\/|$)/.test(path)) return "Consents";
  if (/^\/meds(?:\/|$)/.test(path)) return "Supply forecast";
  if (/^\/controlled-counts(?:\/|$)/.test(path)) return "Controlled counts";
  if (/^\/medication-orders(?:\/|$)/.test(path)) return "Medication orders";
  if (/^\/(?:checklists|weekly-checklist)(?:\/|$)/.test(path)) return "Weekly checklist";
  if (/^\/hub(?:\/|$)/.test(path)) return "Employee Hub";
  if (/^\/recognition(?:\/|$)/.test(path)) return "Recognition";
  if (/^\/plans(?:\/|$)/.test(path)) return "Individuals";
  if (/^\/requirements(?:\/|$)/.test(path)) return "Requirements";
  if (/^\/corrective-actions(?:\/|$)/.test(path)) return "Audit Me";
  if (/^\/audit(?:\/|$)/.test(path)) return "Audit Me";
  if (/^\/(?:qa|qa-audits)(?:\/|$)/.test(path)) return "QA Review";
  if (/^\/delegations(?:\/|$)/.test(path)) return "Delegations";
  if (/^\/messages(?:\/|$)/.test(path)) return "Messages";
  if (/^\/documents\/extractions(?:\/|$)/.test(path)) return "Extraction review";
  return null;
}

/**
 * Page plus the person and anchor a link names. A hash is kept only when it
 * is a simple element id, so it can be passed to querySelector.
 */
export function notificationDestination(link: string): {
  page: string;
  individualId: string | null;
  hash: string | null;
  /** T591: the conversation a `/messages/<threadId>` link names. */
  threadId?: string | null;
  /** The home a `/controlled-counts/<siteId>` link names. */
  siteId?: string | null;
} | null {
  const page = notificationPage(link);
  if (!page) return null;
  const hashIndex = link.indexOf("#");
  const beforeHash = hashIndex === -1 ? link : link.slice(0, hashIndex);
  const path = beforeHash.split("?")[0];
  const plans = /^\/plans\/([^/]+)$/.exec(path);
  let individualId: string | null = null;
  if (plans) {
    try {
      individualId = decodeURIComponent(plans[1]);
    } catch {
      individualId = plans[1];
    }
  }
  const rawHash = hashIndex === -1 ? "" : link.slice(hashIndex);
  const hash = /^#[A-Za-z][\w-]*$/.test(rawHash) ? rawHash : null;
  const thread = /^\/messages\/([^/]+)$/.exec(path);
  if (thread) {
    let threadId: string | null;
    try {
      threadId = decodeURIComponent(thread[1]);
    } catch {
      threadId = null;
    }
    return { page, individualId, hash, threadId };
  }
  const count = /^\/controlled-counts\/([^/]+)$/.exec(path);
  if (count) {
    let siteId: string | null;
    try {
      siteId = decodeURIComponent(count[1]);
    } catch {
      siteId = null;
    }
    return { page, individualId, hash, siteId };
  }
  return { page, individualId, hash };
}

/**
 * T591: the conversation a bell row opens — from its `/messages/<id>`
 * link, or (rows stored before that link) its message_thread entity id.
 * Null for anything that is not a message notice.
 */
export function messageNoticeThreadId(row: {
  type: string;
  deep_link: string;
  entity_type: string | null;
  entity_id: string | null;
}): string | null {
  if (row.type !== "message.received") return null;
  const target = notificationDestination(row.deep_link);
  if (target?.threadId) return target.threadId;
  return row.entity_type === "message_thread" && row.entity_id ? row.entity_id : null;
}

/**
 * T663: the event report (GER) a bell row is about. Every writer (both API
 * layers and the database's deadline sweep) stores the report as the row's
 * entity while the link only names the person's chart, so the entity
 * decides, and notices already stored open their report too.
 *
 * T791: a notice asking for a report opens the form that starts it
 * (fallReportStartId; not imported, because an edge function bundles this file).
 */
export function eventReportNoticeId(row: {
  type: string;
  entity_type: string | null;
  entity_id: string | null;
}): string | null {
  if (row.type !== "incident.followup" || !row.entity_id) return null;
  if (row.entity_type === "fall_prompt") return `fall-${row.entity_id}`;
  return row.entity_type === "ger_report" ? row.entity_id : null;
}

/** DB row as the client reads it. */
export interface NotificationRow {
  id: string;
  user_id: string | null;
  type: NotificationType;
  title: string;
  body: string;
  deep_link: string;
  entity_type: string | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
  /** Stored with the row, but the hosted bell does not download these. */
  agency_id?: string;
  role_key?: string | null;
  dedupe_key?: string | null;
}

export function isUnread(row: NotificationRow): boolean {
  return row.read_at == null;
}

export function unreadCount(rows: NotificationRow[]): number {
  return rows.filter(isUnread).length;
}

/**
 * The text an unread badge shows, the same on every bell (the phone shell's
 * and the desktop topbar's): the count up to 99, then "99+". The bell's
 * accessible name always carries the exact count. Returns "" for none.
 */
export function unreadBadgeText(unread: number): string {
  const n = Number.isFinite(unread) ? Math.max(0, Math.floor(unread)) : 0;
  if (n === 0) return "";
  return n > 99 ? "99+" : String(n);
}

/** T818: "ready" only when a count is known; otherwise 0 means "not read yet". */
export type UnreadState = "loading" | "failed" | "ready";

/** What every bell says and shows, so an unknown count never reads as zero. */
export function bellUnread(
  unread: number,
  state: UnreadState,
  zeroLabel: string,
): { label: string; badge: string; known: boolean } {
  if (state === "loading") return { label: "Notifications, checking for unread", badge: "…", known: false };
  if (state === "failed") return { label: "Notifications, unread count could not be loaded", badge: "?", known: false };
  const n = Number.isFinite(unread) ? Math.max(0, Math.floor(unread)) : 0;
  return { label: n > 0 ? `Notifications, ${n} unread` : zeroLabel, badge: unreadBadgeText(n), known: true };
}

export type NotificationStatus = "compliant" | "expiring" | "expired" | "missing" | "late" | "pending";

/**
 * Icon + text presentation for each type, matching the StatusBadge status
 * union ('compliant'|'expiring'|'expired'|'missing'|'late'|'pending') so the
 * badge can be swapped in later. Status is never conveyed by color alone.
 */
export const NOTIFICATION_META: Record<
  NotificationType,
  { status: NotificationStatus; label: string }
> = {
  "password_reset": { status: "pending", label: "Password reset" },
  "consent.packet_signed": {status:"compliant",label:"Consent packet filed"},
  "consent.packet_outstanding": {status:"missing",label:"Outstanding consent packet"},
  "consent.missing": { status: "missing", label: "Consent needs attention" },
  "consent.expiring": { status: "expiring", label: "Consent expiring soon" },
  "training.assigned": { status: "pending", label: "Training assigned" },
  "training.due_soon": { status: "expiring", label: "Training due soon" },
  "training.overdue": { status: "late", label: "Training overdue" },
  "training.submitted": { status: "pending", label: "Training checklist to review" },
  "training.returned": { status: "late", label: "Training checklist returned" },
  "training.approved": { status: "compliant", label: "Training checklist approved" },
  "training.reopened": { status: "pending", label: "New training items assigned" },
  "certificate.expiring": { status: "expiring", label: "Certificate expiring" },
  "certificate.expired": { status: "expired", label: "Certificate expired" },
  "certificate.submitted": { status: "pending", label: "Certificate to review" },
  "certificate.approved": { status: "compliant", label: "Certificate approved" },
  "certificate.rejected": { status: "late", label: "Certificate not approved" },
  "med.count_discrepancy": { status: "missing", label: "Count is off" },
  "med.low_stock": { status: "expiring", label: "Medication low stock" },
  "med.refusal_review": { status: "late", label: "Nurse review — refusals" },
  "med.prn_followup": { status: "pending", label: "PRN follow-up" },
  "med.prn_frequency": { status: "pending", label: "PRN frequency review" },
  "med.late_recording": { status: "late", label: "Late medication recording" },
  "med.unrecorded": { status: "missing", label: "Unmarked medication" },
  "med.prn_repeat": { status: "pending", label: "PRN follow-up still open" },
  "med.order_expiring": { status: "expiring", label: "Medication order expiring" },
  "med.order_expired": { status: "expired", label: "Medication order expired" },
  "documentation.missing_note": { status: "missing", label: "Missing Shift note" },
  "accountability.warning": { status: "late", label: "Lateness warning" },
  "accountability.dispute": { status: "pending", label: "Point dispute" },
  "accountability.writeup": { status: "late", label: "Lateness write-up" },
  "recognition.awarded": { status: "compliant", label: "Recognition points" },
  "checklist.assigned": { status: "pending", label: "Checklist assigned" },
  "checklist.late": { status: "late", label: "Checklist late" },
  "checklist.missed": { status: "missing", label: "Checklist missed" },
  "checklist.submitted": { status: "compliant", label: "Checklist submitted" },
  "rating.changed": { status: "pending", label: "Rating updated" },
  "review.changed": { status: "pending", label: "Review updated" },
  "recognition.hm_winner": { status: "compliant", label: "House Manager of the Week" },
  "recognition.dsp_winner": { status: "compliant", label: "DSP of the Week" },
  "delegation.unacknowledged": { status: "pending", label: "Delegation unacknowledged" },
  "isp.renewal_soon": { status: "expiring", label: "Plan renewal approaching" },
  "incident.followup": { status: "late", label: "Event report (GER)" },
  "message.received": { status: "pending", label: "New message" },
  "qa.dispute_raised": { status: "pending", label: "QA finding disputed" },
  "qa.dispute_resolved": { status: "compliant", label: "QA dispute resolved" },
  "qa.schedule_due": { status: "expiring", label: "QA audit due" },
  "qa.schedule_overdue": { status: "late", label: "QA audit overdue" },
  "hr.swap_requested": { status: "pending", label: "Shift swap requested" },
  "hr.swap_approved": { status: "compliant", label: "Shift swap approved" },
  "hr.swap_denied": { status: "expired", label: "Shift swap denied" },
  "hr.punch_exception": { status: "pending", label: "Punch flagged for review" },
  // Time exception system: written by the database (report routed to the
  // house's manager as an action item; the decision back to the employee).
  "hr.missed_punch_reported": { status: "pending", label: "Missed punch to review" },
  "hr.missed_punch_decided": { status: "pending", label: "Missed punch decided" },
  "hr.overtime_alert": { status: "late", label: "Overtime" },
  "hr.overtime_approaching": { status: "expiring", label: "Approaching overtime" },
  "hr.time_off_requested": { status: "pending", label: "Time off requested" },
  "hr.time_off_decided": { status: "compliant", label: "Time off decided" },
  "hr.time_off_cancelled": { status: "expired", label: "Time off cancelled" },
  "hr.leave_carryover": { status: "compliant", label: "Leave carried over" },
  "hr.leave_carryover_due": { status: "expiring", label: "Leave carryover due" },
  "hr.open_shift_posted": { status: "pending", label: "Open shift posted" },
  "hr.open_shift_bid": { status: "pending", label: "Bid on an open shift" },
  "hr.open_shift_picked_up": { status: "compliant", label: "Open shift picked up" },
  "hr.open_shift_approved": { status: "compliant", label: "Open shift approved" },
  "care.review_overdue": { status: "expired", label: "Care plan review overdue" },
  "screening.due_soon": { status: "expiring", label: "Health screening due soon" },
  "screening.overdue": { status: "expired", label: "Health screening overdue" },
  "hr.open_shift_denied": { status: "expired", label: "Open shift not approved" },
  "hr.shift_scheduled": { status: "pending", label: "You are scheduled" },
  "hr.shift_changed": { status: "late", label: "Your shift changed" },
  "hr.shift_cancelled": { status: "expired", label: "Your shift was cancelled" },
  "hr.shift_reminder": { status: "pending", label: "Shift reminder" },
  "hr.shift_unpublished_soon": { status: "late", label: "Shift starts soon but is not published" },
  "delegation.review_ready": { status: "pending", label: "Delegation ready for review" },
  "physician_order.due_soon": { status: "expiring", label: "Physician orders due soon" },
  "physician_order.overdue": { status: "expired", label: "Physician orders overdue" },
  "physician_order.signature_pending": { status: "late", label: "Signed physician orders not back" },
  "delegation.published": { status: "pending", label: "Delegation training published" },
  "delegation.ack_overdue": { status: "late", label: "Delegation acknowledgment overdue" },
  "appointment.scheduled": { status: "pending", label: "New appointment" },
  "appointment.changed": { status: "late", label: "Appointment changed" },
  "appointment.cancelled": { status: "expired", label: "Appointment cancelled" },
  "appointment.reminder": { status: "pending", label: "Appointment reminder" },
  "candidate.submitted": { status: "pending", label: "Candidate application received" },
  "cover_sheet.manager_requested": { status: "pending", label: "Cover sheet waiting for your section" },
  "cover_sheet.completed": { status: "compliant", label: "Applicant cover sheet complete" },
  "document.extraction_ready": { status: "pending", label: "Document ready to review" },
  "document.extraction_approved": { status: "compliant", label: "Document approved" },
  "document.item_activated": { status: "compliant", label: "Now being tracked" },
  "document.requested": { status: "pending", label: "Document requested" },
  // T777: written by the database when someone is named, never by the browser.
  "admission.owner_assigned": { status: "pending", label: "ISP admission owner" },
};

/**
 * T652: the bell's type filter. Every type lands in exactly one group;
 * anything unlisted (a type newer than this build) reads as "Other".
 */
export type NotificationCategory =
  | "schedule" | "appointments" | "messages" | "medications" | "training" | "records" | "other";

export const NOTIFICATION_CATEGORIES: { id: NotificationCategory; label: string }[] = [
  { id: "schedule", label: "Shifts and time" },
  { id: "appointments", label: "Appointments" },
  { id: "messages", label: "Messages" },
  { id: "medications", label: "Medications" },
  { id: "training", label: "Training and certificates" },
  { id: "records", label: "Records and reviews" },
  { id: "other", label: "Other" },
];

const CATEGORY_BY_PREFIX: Record<string, NotificationCategory> = {
  hr: "schedule",
  appointment: "appointments",
  message: "messages",
  med: "medications",
  physician_order: "medications",
  training: "training",
  certificate: "training",
  delegation: "training",
  consent: "records",
  care: "records",
  admission: "records",
  screening: "records",
  isp: "records",
  incident: "records",
  documentation: "records",
  document: "records",
  checklist: "records",
  qa: "records",
  review: "records",
};

export function notificationCategory(type: string): NotificationCategory {
  return CATEGORY_BY_PREFIX[type.split(".")[0]] ?? "other";
}

/** The groups present in these rows, in the fixed order, with counts. */
export function notificationCategoryCounts(rows: { type: string }[]) {
  return NOTIFICATION_CATEGORIES
    .map((category) => ({
      ...category,
      count: rows.filter((row) => notificationCategory(row.type) === category.id).length,
    }))
    .filter((category) => category.count > 0);
}

export function metaForType(type: NotificationType) {
  // T663: a type newer than this build reads as words, never as its code.
  return NOTIFICATION_META[type] ?? { status: "pending" as const, label: "Update" };
}

/**
 * Event-source factories: each builds a payload from a REAL event — a
 * training assignment, a certificate record, a med inventory projection, or
 * a checklist lifecycle transition. No fakes: every field traces to the
 * entity the event names.
 */
export function trainingAssignedPayload(input: {
  agencyId: string;
  userId: string;
  trainingId: string;
  trainingTitle: string;
  staffName?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "training.assigned",
    title: "New training assigned",
    body: input.staffName
      ? `${input.staffName}, you've been assigned training: ${input.trainingTitle}.`
      : `You've been assigned training: ${input.trainingTitle}.`,
    deepLink: `/training/${input.trainingId}`,
    entityType: "training",
    entityId: input.trainingId,
    dedupeKey: dedupeKeyFor("training.assigned", input.trainingId, input.userId),
  };
}

export function trainingDueSoonPayload(input: {
  agencyId: string;
  userId: string;
  trainingId: string;
  trainingTitle: string;
  daysLeft: number;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "training.due_soon",
    title: "Training due soon",
    body: `${input.trainingTitle} is due in ${input.daysLeft} day${input.daysLeft === 1 ? "" : "s"}. Complete it before the deadline.`,
    deepLink: `/training/${input.trainingId}`,
    entityType: "training",
    entityId: input.trainingId,
    dedupeKey: dedupeKeyFor("training.due_soon", input.trainingId, input.userId),
  };
}

export function trainingOverduePayload(input: {
  agencyId: string;
  userId: string;
  trainingId: string;
  trainingTitle: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "training.overdue",
    title: "Training overdue",
    body: `${input.trainingTitle} is past its due date. Complete it now to stay compliant.`,
    deepLink: `/training/${input.trainingId}`,
    entityType: "training",
    entityId: input.trainingId,
    dedupeKey: dedupeKeyFor("training.overdue", input.trainingId, input.userId),
  };
}

export function certificateExpiringPayload(input: {
  agencyId: string;
  userId: string;
  certificateId: string;
  certName: string;
  daysRemaining: number;
  expiresOn?: string;
  band?: number;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "certificate.expiring",
    title: "Certificate expiring",
    body: `${input.certName} expires in ${input.daysRemaining} day${input.daysRemaining === 1 ? "" : "s"}. Renew it to keep clearance current.`,
    deepLink: `/certificates/${input.certificateId}`,
    entityType: "certificate",
    entityId: input.certificateId,
    dedupeKey: dedupeKeyFor("certificate.expiring", input.certificateId, ...[input.expiresOn, input.band].filter((part): part is string | number => part !== undefined)),
  };
}

export function certificateExpiredPayload(input: {
  agencyId: string;
  userId: string;
  certificateId: string;
  certName: string;
  expiresOn?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "certificate.expired",
    title: "Certificate expired",
    body: `${input.certName} has expired. A renewed certificate must be on file to restore clearance.`,
    deepLink: `/certificates/${input.certificateId}`,
    entityType: "certificate",
    entityId: input.certificateId,
    dedupeKey: dedupeKeyFor("certificate.expired", input.certificateId, ...(input.expiresOn ? [input.expiresOn] : [])),
  };
}

export function medLowStockPayload(input: {
  agencyId: string;
  roleKey: string;
  medId: string;
  medName: string;
  siteName?: string;
  daysRemaining: number;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    roleKey: input.roleKey,
    type: "med.low_stock",
    title: "Medication low stock",
    body: input.siteName
      ? `${input.medName} at ${input.siteName} has about ${input.daysRemaining} day${input.daysRemaining === 1 ? "" : "s"} left. Reorder now.`
      : `${input.medName} has about ${input.daysRemaining} day${input.daysRemaining === 1 ? "" : "s"} left. Reorder now.`,
    deepLink: `/meds/${input.medId}`,
    entityType: "med_inventory",
    entityId: input.medId,
    dedupeKey: dedupeKeyFor("med.low_stock", input.medId),
  };
}

export function checklistAssignedPayload(input: {
  agencyId: string;
  userId: string;
  checklistId: string;
  checklistTitle: string;
  houseName?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "checklist.assigned",
    title: "Checklist assigned",
    body: input.houseName
      ? `You've been assigned the ${input.checklistTitle} for ${input.houseName}.`
      : `You've been assigned the ${input.checklistTitle}.`,
    deepLink: `/checklists/${input.checklistId}`,
    entityType: "checklist",
    entityId: input.checklistId,
    dedupeKey: dedupeKeyFor("checklist.assigned", input.checklistId, input.userId),
  };
}

export function checklistLatePayload(input: {
  agencyId: string;
  roleKey: string;
  checklistId: string;
  checklistTitle: string;
  houseName?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    roleKey: input.roleKey,
    type: "checklist.late",
    title: "Checklist running late",
    body: input.houseName
      ? `The ${input.checklistTitle} for ${input.houseName} is past due.`
      : `The ${input.checklistTitle} is past due.`,
    deepLink: `/checklists/${input.checklistId}`,
    entityType: "checklist",
    entityId: input.checklistId,
    dedupeKey: dedupeKeyFor("checklist.late", input.checklistId),
  };
}

export function checklistMissedPayload(input: {
  agencyId: string;
  roleKey: string;
  checklistId: string;
  checklistTitle: string;
  houseName?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    roleKey: input.roleKey,
    type: "checklist.missed",
    title: "Checklist missed",
    body: input.houseName
      ? `The ${input.checklistTitle} for ${input.houseName} was not completed this cycle.`
      : `The ${input.checklistTitle} was not completed this cycle.`,
    deepLink: `/checklists/${input.checklistId}`,
    entityType: "checklist",
    entityId: input.checklistId,
    dedupeKey: dedupeKeyFor("checklist.missed", input.checklistId),
  };
}

export function checklistSubmittedPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  checklistId: string;
  checklistTitle: string;
  submittedByName?: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "checklist.submitted",
    title: "Checklist submitted",
    body: input.submittedByName
      ? `${input.submittedByName} submitted the ${input.checklistTitle}.`
      : `The ${input.checklistTitle} was submitted.`,
    deepLink: `/checklists/${input.checklistId}`,
    entityType: "checklist",
    entityId: input.checklistId,
    dedupeKey: dedupeKeyFor("checklist.submitted", input.checklistId),
  };
}

export interface NotificationGroup {
  key: string;
  /** Every row in the group, in panel order (the order rows were given). */
  rows: NotificationRow[];
  /**
   * The member whose title/body/deep link represent the group (its first).
   * A consent summary keeps that member's link but speaks for all of them.
   */
  head: NotificationRow;
  unreadCount: number;
}

/**
 * T663: consent gaps arrive one notice per person and consent, so an agency
 * could open the bell to a hundred of them with everything else buried.
 * They are all worked from the Consents page, so each kind folds into one
 * row; every notice is still listed under "Show all".
 */
const CONSENT_SUMMARY: Partial<Record<NotificationType, { title: string; body: string }>> = {
  "consent.missing": {
    title: "Consents need attention",
    body: "Open Consents to see each person and what is needed.",
  },
  "consent.expiring": {
    title: "Consents expiring soon",
    body: "Open Consents to see each person and the date.",
  },
  "consent.packet_outstanding": {
    title: "Consent packets not finished",
    body: "Open Consents to see who still needs to sign.",
  },
};

/**
 * Bell display grouping (simulation batches 51/52/58): repeat reminders
 * about the SAME subject — the same type about the same entity, e.g.
 * dozens of "PRN follow-up still open" rows for one medication, or a run
 * of "Unmarked medication" rows for one home — collapse into one bell row
 * with a count, so a flood of repeats cannot bury everything else.
 * Grouping is display-only: every row keeps its own read state, marking
 * the group read marks each member, and the badge count still counts
 * individual unread rows. Rows with no entity never merge; a group sits
 * at the position of its first (newest) member.
 */
export function groupNotifications(rows: NotificationRow[]): NotificationGroup[] {
  const groups: NotificationGroup[] = [];
  const byKey = new Map<string, NotificationGroup>();
  for (const row of rows) {
    const summary = CONSENT_SUMMARY[row.type];
    const key = summary
      ? row.type
      : row.entity_id
        ? `${row.type}|${row.entity_type ?? ""}|${row.entity_id}`
        : null;
    if (key) {
      const existing = byKey.get(key);
      if (existing) {
        existing.rows.push(row);
        if (summary) existing.head = { ...existing.rows[0], ...summary };
        if (isUnread(row)) existing.unreadCount += 1;
        continue;
      }
    }
    const group: NotificationGroup = {
      key: key ?? `row:${row.id}`,
      rows: [row],
      head: row,
      unreadCount: isUnread(row) ? 1 : 0,
    };
    groups.push(group);
    if (key) byKey.set(key, group);
  }
  return groups;
}

/** How many of the newest rows (read or unread) the bell loads. */
export const NOTIFICATION_RECENT_WINDOW = 100;

/**
 * The bell's load window (Wave 4A, retest batches 305-306): the newest
 * `recentLimit` rows of any state, PLUS every unread row however old.
 * A plain newest-100 cut let hundreds of read med.prn_repeat /
 * med.unrecorded rows push a nurse's unread consent alerts to rank ~367,
 * so the bell never showed them. Unread work is never cut off by the
 * window; read history is. Input may hold duplicates (the hosted fetch
 * merges two passes); the result is deduped by id and ordered newest
 * first, the same order the single-pass fetch produced.
 */
export function windowNotifications(
  rows: NotificationRow[],
  recentLimit = NOTIFICATION_RECENT_WINDOW,
): NotificationRow[] {
  const byId = new Map<string, NotificationRow>();
  for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, row);
  const ordered = [...byId.values()].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id),
  );
  return ordered.filter((row, index) => index < recentLimit || isUnread(row));
}

/** Sort newest first, unread before read when equal — the panel's order. */
export function sortNotifications(rows: NotificationRow[]): NotificationRow[] {
  return [...rows].sort((a, b) => {
    if (isUnread(a) !== isUnread(b)) return isUnread(a) ? -1 : 1;
    return (
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  });
}

/**
 * Mark-as-read state transitions, pure so the hook and tests share them.
 * - markOneRead: stamps read_at on the matching row (others untouched).
 * - markAllRead: stamps read_at on every unread row with `now`.
 */
export function markOneRead(
  rows: NotificationRow[],
  id: string,
  now: string,
): NotificationRow[] {
  return rows.map((row) =>
    row.id === id && isUnread(row) ? { ...row, read_at: now } : row,
  );
}

export function markAllRead(
  rows: NotificationRow[],
  now: string,
): NotificationRow[] {
  return rows.map((row) => (isUnread(row) ? { ...row, read_at: now } : row));
}

/* ------------------------------------------------------------------ */
/* Recognition payloads (winners-only recognition)                     */
/* ------------------------------------------------------------------ */

/**
 * A DSP changed their 1–5 rating of a house manager. Targeted at the HM.
 * The dedupe key is the individual history row id, so every change notifies
 * exactly once and later legitimate changes are never suppressed.
 */
export function dspRatingChangedPayload(input: {
  agencyId: string;
  hmUserId: string;
  historyId: string;
  ratingId: string;
  dspName: string;
  rating: number;
  ratingLabel: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.hmUserId,
    type: "rating.changed",
    title: "Your rating was updated",
    body: `${input.dspName} updated their rating of you to ${input.rating} of 5 (${input.ratingLabel}).`,
    deepLink: "/recognition",
    entityType: "dsp_hm_rating",
    entityId: input.ratingId,
    dedupeKey: dedupeKeyFor("rating.changed", input.historyId),
  };
}

/**
 * A house manager changed their 1–5 review of a DSP. Targeted at the DSP.
 * Dedupe is per history row, same as ratings.
 */
export function hmReviewChangedPayload(input: {
  agencyId: string;
  dspUserId: string;
  historyId: string;
  reviewId: string;
  hmName: string;
  rating: number;
  ratingLabel: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.dspUserId,
    type: "review.changed",
    title: "Your review was updated",
    body: `${input.hmName} updated their review of you to ${input.rating} of 5 (${input.ratingLabel}).`,
    deepLink: "/recognition",
    entityType: "hm_dsp_review",
    entityId: input.reviewId,
    dedupeKey: dedupeKeyFor("review.changed", input.historyId),
  };
}

function winnerPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  category: "recognition.hm_winner" | "recognition.dsp_winner";
  winnerName: string;
  weekStart: string;
  weekLabel: string;
  self: boolean;
}): NotificationPayload {
  const hm = input.category === "recognition.hm_winner";
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: input.category,
    title: input.self
      ? hm
        ? "You're House Manager of the Week"
        : "You're DSP of the Week"
      : hm
        ? "House Manager of the Week"
        : "DSP of the Week",
    body: input.self
      ? `Congratulations, ${input.winnerName}. Your work stood out for the week of ${input.weekLabel}.`
      : `${input.winnerName} is ${hm ? "House Manager" : "DSP"} of the Week for the week of ${input.weekLabel}.`,
    deepLink: "/recognition",
    entityType: "recognition_winner",
    entityId: `${input.category}:${input.weekStart}`,
    dedupeKey: dedupeKeyFor(
      input.category,
      input.weekStart,
      input.userId ?? input.roleKey ?? "all",
    ),
  };
}

/** Personal celebration notification for the winner. */
export function hmWinnerSelfPayload(input: {
  agencyId: string;
  winnerUserId: string;
  winnerName: string;
  weekStart: string;
  weekLabel: string;
}): NotificationPayload {
  return winnerPayload({ ...input, userId: input.winnerUserId, category: "recognition.hm_winner", self: true });
}

/** Personal celebration notification for the winner. */
export function dspWinnerSelfPayload(input: {
  agencyId: string;
  winnerUserId: string;
  winnerName: string;
  weekStart: string;
  weekLabel: string;
}): NotificationPayload {
  return winnerPayload({ ...input, userId: input.winnerUserId, category: "recognition.dsp_winner", self: true });
}

/** Role-broadcast celebration so the team hears about the winner. */
export function hmWinnerBroadcastPayload(input: {
  agencyId: string;
  roleKey: string;
  winnerName: string;
  weekStart: string;
  weekLabel: string;
}): NotificationPayload {
  return winnerPayload({ ...input, category: "recognition.hm_winner", self: false });
}

/** Role-broadcast celebration so the team hears about the winner. */
export function dspWinnerBroadcastPayload(input: {
  agencyId: string;
  roleKey: string;
  winnerName: string;
  weekStart: string;
  weekLabel: string;
}): NotificationPayload {
  return winnerPayload({ ...input, category: "recognition.dsp_winner", self: false });
}

/* ------------------------------------------------------------------ */
/* Delegation payloads (delegation lifecycle: review → publish → ack)   */
/* ------------------------------------------------------------------ */

/**
 * An assignment was created and is waiting on a reviewer. Notifies the
 * reviewer — template activation itself notifies nobody.
 */
export function delegationReviewReadyPayload(input: {
  agencyId: string;
  userId: string;
  assignmentId: string;
  templateName: string;
  individualName: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "delegation.review_ready",
    title: "Delegation ready for review",
    body: `The ${input.templateName} delegation for ${input.individualName} is ready for review.`,
    deepLink: "/delegations/templates",
    entityType: "delegation_assignment",
    entityId: input.assignmentId,
    dedupeKey: dedupeKeyFor("delegation.review_ready", input.assignmentId, input.userId),
  };
}

/**
 * A delegation template was published and is now in effect. Notifies site
 * staff so they review and sign the new training.
 */
export function delegationPublishedPayload(input: {
  agencyId: string;
  userId: string;
  assignmentId: string;
  templateName: string;
  individualName: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "delegation.published",
    title: "New delegation training to review",
    body: `New delegation training published: ${input.templateName} for ${input.individualName}. Please review and sign.`,
    deepLink: "/delegations/templates",
    entityType: "delegation_assignment",
    entityId: input.assignmentId,
    dedupeKey: dedupeKeyFor("delegation.published", input.assignmentId, input.userId),
  };
}

/**
 * The overdue sweep fired: a staff member's acknowledgment is past due.
 * Notifies the staff member (and managers), naming the days overdue.
 */
export function delegationAckOverduePayload(input: {
  agencyId: string;
  userId: string;
  assignmentId: string;
  templateName: string;
  individualName: string;
  daysOverdue: number;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    type: "delegation.ack_overdue",
    title: "Delegation acknowledgment overdue",
    body: `${input.individualName}'s acknowledgment of ${input.templateName} is ${input.daysOverdue} day${input.daysOverdue === 1 ? "" : "s"} overdue. Complete and sign it now.`,
    deepLink: "/delegations/templates",
    entityType: "delegation_assignment",
    entityId: input.assignmentId,
    dedupeKey: dedupeKeyFor("delegation.ack_overdue", input.assignmentId, input.userId),
  };
}

export function delegationUnacknowledgedPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  acknowledgmentId: string;
  delegationTitle: string;
  staffName?: string;
  individualName?: string;
}): NotificationPayload {
  const who = input.staffName ? `${input.staffName}, ` : "";
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "delegation.unacknowledged",
    title: "Delegation needs your signature",
    body: input.individualName
      ? `${who}the delegation "${input.delegationTitle}" for ${input.individualName} is still unsigned. Review and sign it to stay compliant.`
      : `${who}the delegation "${input.delegationTitle}" is still unsigned. Review and sign it to stay compliant.`,
    deepLink: "/delegations",
    entityType: "delegation_acknowledgment",
    entityId: input.acknowledgmentId,
    dedupeKey: dedupeKeyFor("delegation.unacknowledged", input.acknowledgmentId),
  };
}

/**
 * A plan/ISP renewal is approaching. Targeted at the program manager
 * who owns renewals. Dedupe is per plan + due date so each renewal cycle
 * notifies once.
 */
export function ispRenewalSoonPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  planId: string;
  planTitle: string;
  individualName: string;
  dueOn: string;
  daysRemaining: number;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "isp.renewal_soon",
    title: "Plan renewal approaching",
    body:
      `Action required: ${input.planTitle} for ${input.individualName} ` +
      `renews in ${input.daysRemaining} day${input.daysRemaining === 1 ? "" : "s"} ` +
      `(${input.dueOn}). Start the renewal now to avoid a lapse in the plan.`,
    deepLink: "/delegations",
    entityType: "plan_renewal",
    entityId: input.planId,
    dedupeKey: dedupeKeyFor("isp.renewal_soon", input.planId, input.dueOn),
  };
}

/**
 * An incident needs follow-up: reported but no follow-up record, or the
 * next-business-day filing window is closing. Targeted at managers.
 */
export function incidentFollowupPayload(input: {
  agencyId: string;
  roleKey: string;
  incidentId: string;
  summary: string;
  occurredOn: string;
  followupDueOn: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    roleKey: input.roleKey,
    type: "incident.followup",
    title: "Incident follow-up due",
    body:
      `Action required: follow up on the incident from ${input.occurredOn} ` +
      `(${input.summary}) by ${input.followupDueOn}. ` +
      `File the follow-up electronically to meet the next-business-day requirement.`,
    deepLink: "/audit",
    entityType: "incident",
    entityId: input.incidentId,
    dedupeKey: dedupeKeyFor("incident.followup", input.incidentId),
  };
}

/* ------------------------------------------------------------------ */
/* HR shift-swap payloads (request → manager decision)                  */
/* ------------------------------------------------------------------ */

/**
 * A staff member posted a shift for swap. Notifies the scheduling managers
 * (roleKey broadcast, e.g. "house_manager" / "program_manager") so they can
 * review and approve it.
 */
export function swapRequestedPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  swapId: string;
  title: string;
  body: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "hr.swap_requested",
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_shift_swap",
    entityId: input.swapId,
    // Each person or role gets their own; post_shift_swap_for writes the same key.
    dedupeKey: dedupeKeyFor("hr.swap_requested", input.swapId, input.userId ?? input.roleKey ?? ""),
  };
}

/**
 * A manager decided a shift swap (claim approval or a request decision).
 * Notifies the requester with the outcome; a claim is also routed through
 * this builder with approved=true.
 */
export function swapDecidedPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  swapId: string;
  approved: boolean;
  title: string;
  body: string;
}): NotificationPayload {
  const type: NotificationType = input.approved ? "hr.swap_approved" : "hr.swap_denied";
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type,
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_shift_swap",
    entityId: input.swapId,
    dedupeKey: dedupeKeyFor(type, input.swapId),
  };
}

/* ------------------------------------------------------------------ */
/* HR time-off payloads (request → decision / cancellation)             */
/* ------------------------------------------------------------------ */

/**
 * An employee submitted a time-off request. Broadcast to the approver
 * roles (house_manager / program_manager) — the dedupe key carries the
 * role so each role's broadcast is its own row, once per request.
 */
export function timeOffRequestedPayload(input: {
  agencyId: string;
  roleKey: string;
  requestId: string;
  title: string;
  body: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: null,
    roleKey: input.roleKey,
    type: "hr.time_off_requested",
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_time_off_request",
    entityId: input.requestId,
    dedupeKey: dedupeKeyFor("hr.time_off_requested", input.requestId, input.roleKey),
  };
}

/** A manager decided a time-off request. Notifies the employee. */
export function timeOffDecidedPayload(input: {
  agencyId: string;
  userId: string;
  requestId: string;
  approved: boolean;
  title: string;
  body: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId,
    roleKey: null,
    type: "hr.time_off_decided",
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_time_off_request",
    entityId: input.requestId,
    dedupeKey: dedupeKeyFor("hr.time_off_decided", input.requestId, input.approved ? "approved" : "denied"),
  };
}

/**
 * A time-off request was cancelled. When a manager cancels, the employee
 * is notified (userId set); when the employee cancels their own pending
 * request, the approver roles are notified instead (roleKey set).
 */
export function timeOffCancelledPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  requestId: string;
  title: string;
  body: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "hr.time_off_cancelled",
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_time_off_request",
    entityId: input.requestId,
    dedupeKey: dedupeKeyFor(
      "hr.time_off_cancelled",
      input.requestId,
      input.userId ?? input.roleKey ?? "",
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Kiosk punch payloads (exception flagged → overtime trending)         */
/* ------------------------------------------------------------------ */

/**
 * A manager flagged a staff member's punch for correction from the
 * exceptions dashboard. Targeted at the staff member so they see why
 * their punch is under review. Emitted once per correction (the dedupe
 * key is the correction id).
 */
export function punchExceptionPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  correctionId: string;
  title: string;
  body: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "hr.punch_exception",
    title: input.title,
    body: input.body,
    deepLink: "/hub",
    entityType: "hr_punch_exception",
    entityId: input.correctionId,
    dedupeKey: dedupeKeyFor("hr.punch_exception", input.correctionId),
  };
}

/**
 * A staff member is approaching overtime this week (the agency's approaching
 * line, 36h by default). Sent to the staff member and to the scheduling
 * managers; dedupe is per staff member + week + recipient.
 */
export function overtimeApproachingPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  staffId: string;
  staffName: string;
  hoursWorked: number;
  weekLabel: string;
  forStaffMember: boolean;
  /** Flag line (weekly limit + tolerance). Defaults keep older callers on 41h. */
  flagHours?: number;
  /** "Sunday–Saturday" unless the agency starts the week on Monday. */
  weekRange?: string;
}): NotificationPayload {
  const hours = input.hoursWorked.toFixed(1);
  const flag = input.flagHours ?? 41;
  const week = input.weekRange ?? "Sunday–Saturday";
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "hr.overtime_approaching",
    title: "Approaching overtime",
    body: input.forStaffMember
      ? `You're at ${hours}h this week (${week}). Past ${flag} hours needs your manager's approval.`
      : `${input.staffName} is at ${hours}h this week. Past ${flag} hours is overtime; check their upcoming shifts.`,
    deepLink: "/hub",
    entityType: "hr_punch_exception",
    entityId: input.staffId,
    dedupeKey: dedupeKeyFor(
      "hr.overtime_approaching",
      input.staffId,
      `${input.weekLabel}:${input.forStaffMember ? "self" : input.roleKey ?? input.userId ?? ""}`,
    ),
  };
}

/**
 * A staff member is trending toward overtime this week. Broadcast to the
 * scheduling managers (roleKey, e.g. "house_manager" / "program_manager")
 * so they can adjust upcoming shifts. Dedupe is per staff member + week
 * label so the dashboard's auto-refresh can't spam the same alert.
 */
export function overtimeAlertPayload(input: {
  agencyId: string;
  userId?: string | null;
  roleKey?: string | null;
  staffId: string;
  staffName: string;
  hoursWorked: number;
  thresholdHours: number;
  weekLabel: string;
}): NotificationPayload {
  return {
    agencyId: input.agencyId,
    userId: input.userId ?? null,
    roleKey: input.roleKey ?? null,
    type: "hr.overtime_alert",
    title: "Overtime",
    body:
      `${input.staffName} has worked ${input.hoursWorked.toFixed(1)}h this week ` +
      `(flagged past ${input.thresholdHours}h). Review their upcoming shifts.`,
    deepLink: "/hub",
    entityType: "hr_punch_exception",
    entityId: input.staffId,
    dedupeKey: dedupeKeyFor("hr.overtime_alert", input.staffId, input.weekLabel, input.roleKey ?? input.userId ?? ""),
  };
}
