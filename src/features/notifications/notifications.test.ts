import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildNotificationRow,
  checklistAssignedPayload,
  checklistLatePayload,
  checklistMissedPayload,
  checklistSubmittedPayload,
  certificateExpiringPayload,
  certificateExpiredPayload,
  dedupeKeyFor,
  delegationAckOverduePayload,
  delegationPublishedPayload,
  delegationReviewReadyPayload,
  groupNotifications,
  unreadBadgeText,
  isNotificationType,
  isUnread,
  isWellFormedDeepLink,
  markAllRead,
  markOneRead,
  medLowStockPayload,
  metaForType,
  sortNotifications,
  timeOffCancelledPayload,
  timeOffDecidedPayload,
  timeOffRequestedPayload,
  trainingAssignedPayload,
  trainingDueSoonPayload,
  trainingOverduePayload,
  unreadCount,
  NOTIFICATION_TYPES,
  type NotificationRow,
} from "./notify";

const AGENCY = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000002";
const TRAINING = "00000000-0000-4000-8000-000000000010";
const CERT = "00000000-0000-4000-8000-000000000020";
const MED = "00000000-0000-4000-8000-000000000030";
const CHECKLIST = "00000000-0000-4000-8000-000000000040";
const ASSIGNMENT = "00000000-0000-4000-8000-000000000050";

function row(partial: Partial<NotificationRow>): NotificationRow {
  return {
    id: "00000000-0000-4000-8000-000000000100",
    agency_id: AGENCY,
    user_id: USER,
    role_key: null,
    type: "training.assigned",
    title: "t",
    body: "b",
    deep_link: "/training/x",
    entity_type: null,
    entity_id: null,
    dedupe_key: null,
    read_at: null,
    created_at: "2026-09-13T12:00:00.000Z",
    ...partial,
  };
}

test("all notification types are known contract types", () => {
  // 72: the time exception system adds hr.missed_punch_reported and
  // hr.missed_punch_decided (written by the database, never by the browser).
  // 77: D72 adds the five hr.shift_* notices (scheduled, changed,
  // cancelled, reminder, unpublished-soon), written by the hr_shifts
  // triggers and the shift-reminders sweep.
  // 78: T652 adds appointment.reminder, written by the appointment sweep.
  // 81: T688 adds appointment.scheduled, .changed and .cancelled, written by
  // the appointments trigger.
  // 84: T663 names the three document.* notices the document tables already
  // write, which used to show as their raw code.
  // 87: staff certificate uploads add certificate.submitted, .approved and
  // .rejected, written by the submit and decide functions.
  // 88: T777 adds admission.owner_assigned, written by the database when an
  // Individual's ISP admission owner is named.
  // 89: med.count_discrepancy, written by the controlled count function.
  // 90: T779 adds document.requested, written by request_binder_document.
  // 92: the two leave carryover notices (your hours carried; HR, a run is due).
  assert.equal(NOTIFICATION_TYPES.length, 92);
  for (const t of NOTIFICATION_TYPES) {
    assert.ok(isNotificationType(t), t);
  }
  assert.equal(metaForType("password_reset").label, "Password reset");
  assert.ok(!isNotificationType("invoice.paid"));
  assert.ok(!isNotificationType(""));
});

test("time-off payloads map to snake_case DB rows with per-request dedupe", () => {
  const REQUEST = "00000000-0000-4000-8000-000000000060";
  const requested = buildNotificationRow(
    timeOffRequestedPayload({
      agencyId: AGENCY,
      roleKey: "house_manager",
      requestId: REQUEST,
      title: "Time off requested",
      body: "Alex requested Earned Time Off.",
    }),
  );
  assert.equal(requested.type, "hr.time_off_requested");
  assert.equal(requested.user_id, null);
  assert.equal(requested.role_key, "house_manager");
  assert.equal(requested.deep_link, "/hub");
  assert.equal(requested.entity_type, "hr_time_off_request");
  assert.equal(requested.entity_id, REQUEST);
  // The same request broadcast to the other approver role dedupes apart.
  const pmCopy = timeOffRequestedPayload({
    agencyId: AGENCY,
    roleKey: "program_manager",
    requestId: REQUEST,
    title: "Time off requested",
    body: "Alex requested Earned Time Off.",
  });
  assert.notEqual(pmCopy.dedupeKey, requested.dedupe_key);

  const decided = buildNotificationRow(
    timeOffDecidedPayload({
      agencyId: AGENCY,
      userId: USER,
      requestId: REQUEST,
      approved: true,
      title: "Time off approved",
      body: "Your request was approved.",
    }),
  );
  assert.equal(decided.type, "hr.time_off_decided");
  assert.equal(decided.user_id, USER);
  assert.equal(decided.role_key, null);

  const cancelled = buildNotificationRow(
    timeOffCancelledPayload({
      agencyId: AGENCY,
      userId: USER,
      requestId: REQUEST,
      title: "Time off cancelled",
      body: "Your time off was cancelled.",
    }),
  );
  assert.equal(cancelled.type, "hr.time_off_cancelled");
  assert.equal(cancelled.user_id, USER);
  assert.ok(metaForType("hr.time_off_requested").label.length > 0);
});

test("training.assigned payload maps to a snake_case DB row", () => {
  const row = buildNotificationRow(
    trainingAssignedPayload({
      agencyId: AGENCY,
      userId: USER,
      trainingId: TRAINING,
      trainingTitle: "CPI Refresher",
    }),
  );
  assert.equal(row.agency_id, AGENCY);
  assert.equal(row.user_id, USER);
  assert.equal(row.role_key, null);
  assert.equal(row.type, "training.assigned");
  assert.equal(row.title, "New training assigned");
  assert.ok((row.body as string).includes("CPI Refresher"));
  assert.equal(row.deep_link, `/training/${TRAINING}`);
  assert.equal(row.entity_type, "training");
  assert.equal(row.entity_id, TRAINING);
  assert.ok(typeof row.dedupe_key === "string" && row.dedupe_key.length > 0);
  assert.equal(row.read_at, null);
});

test("training.due_soon payload mentions the days left", () => {
  const row = buildNotificationRow(
    trainingDueSoonPayload({
      agencyId: AGENCY,
      userId: USER,
      trainingId: TRAINING,
      trainingTitle: "CPI Refresher",
      daysLeft: 3,
    }),
  );
  assert.equal(row.type, "training.due_soon");
  assert.ok((row.body as string).includes("3 days"));
  assert.ok((row.deep_link as string).startsWith("/training/"));
});

test("training.overdue payload targets the staff member", () => {
  const row = buildNotificationRow(
    trainingOverduePayload({
      agencyId: AGENCY,
      userId: USER,
      trainingId: TRAINING,
      trainingTitle: "CPI Refresher",
    }),
  );
  assert.equal(row.type, "training.overdue");
  assert.equal(row.user_id, USER);
  assert.ok((row.title as string).toLowerCase().includes("overdue"));
});

test("certificate.expiring payload names the cert and countdown", () => {
  const row = buildNotificationRow(
    certificateExpiringPayload({
      agencyId: AGENCY,
      userId: USER,
      certificateId: CERT,
      certName: "CPR",
      daysRemaining: 12,
    }),
  );
  assert.equal(row.type, "certificate.expiring");
  assert.ok((row.body as string).includes("CPR"));
  assert.ok((row.body as string).includes("12 days"));
  assert.equal(row.deep_link, `/certificates/${CERT}`);
});

test("certificate.expired payload is a distinct event from expiring", () => {
  const expiring = buildNotificationRow(
    certificateExpiringPayload({
      agencyId: AGENCY,
      userId: USER,
      certificateId: CERT,
      certName: "CPR",
      daysRemaining: 5,
    }),
  );
  const expired = buildNotificationRow(
    certificateExpiredPayload({
      agencyId: AGENCY,
      userId: USER,
      certificateId: CERT,
      certName: "CPR",
    }),
  );
  assert.notEqual(expiring.dedupe_key, expired.dedupe_key);
  assert.ok((expired.body as string).toLowerCase().includes("expired"));
});

test("med.low_stock payload is a role broadcast", () => {
  const row = buildNotificationRow(
    medLowStockPayload({
      agencyId: AGENCY,
      roleKey: "house_manager",
      medId: MED,
      medName: "Lisinopril 10mg",
      siteName: "Brengman",
      daysRemaining: 2,
    }),
  );
  assert.equal(row.type, "med.low_stock");
  assert.equal(row.user_id, null);
  assert.equal(row.role_key, "house_manager");
  assert.ok((row.body as string).includes("Lisinopril 10mg"));
  assert.ok((row.body as string).includes("Brengman"));
  assert.ok((row.body as string).includes("2 days"));
});

test("checklist.assigned / late / missed / submitted payloads", () => {
  const assigned = buildNotificationRow(
    checklistAssignedPayload({
      agencyId: AGENCY,
      userId: USER,
      checklistId: CHECKLIST,
      checklistTitle: "HM Weekly Checklist",
    }),
  );
  assert.equal(assigned.type, "checklist.assigned");
  assert.equal(assigned.user_id, USER);
  assert.equal(assigned.deep_link, `/checklists/${CHECKLIST}`);

  const late = buildNotificationRow(
    checklistLatePayload({
      agencyId: AGENCY,
      roleKey: "house_manager",
      checklistId: CHECKLIST,
      checklistTitle: "HM Weekly Checklist",
    }),
  );
  assert.equal(late.type, "checklist.late");
  assert.equal(late.role_key, "house_manager");
  assert.equal(late.user_id, null);

  const missed = buildNotificationRow(
    checklistMissedPayload({
      agencyId: AGENCY,
      roleKey: "house_manager",
      checklistId: CHECKLIST,
      checklistTitle: "HM Weekly Checklist",
    }),
  );
  assert.equal(missed.type, "checklist.missed");
  assert.equal(missed.role_key, "house_manager");

  const submitted = buildNotificationRow(
    checklistSubmittedPayload({
      agencyId: AGENCY,
      roleKey: "house_manager",
      checklistId: CHECKLIST,
      checklistTitle: "HM Weekly Checklist",
      submittedByName: "Alice",
    }),
  );
  assert.equal(submitted.type, "checklist.submitted");
  assert.ok((submitted.body as string).includes("Alice"));
});

test("dedupe_key is present and unique per event", () => {
  const a = buildNotificationRow(
    trainingAssignedPayload({
      agencyId: AGENCY,
      userId: USER,
      trainingId: TRAINING,
      trainingTitle: "X",
    }),
  );
  const b = buildNotificationRow(
    trainingAssignedPayload({
      agencyId: AGENCY,
      userId: USER,
      trainingId: TRAINING,
      trainingTitle: "X",
    }),
  );
  assert.equal(a.dedupe_key, b.dedupe_key, "same event dedupes");

  const otherUser = buildNotificationRow(
    trainingAssignedPayload({
      agencyId: AGENCY,
      userId: "00000000-0000-4000-8000-000000000003",
      trainingId: TRAINING,
      trainingTitle: "X",
    }),
  );
  assert.notEqual(a.dedupe_key, otherUser.dedupe_key, "different recipient differs");

  assert.equal(dedupeKeyFor("checklist.late", CHECKLIST), `checklist.late:${CHECKLIST}`);
});

test("buildNotificationRow omits unset optional columns", () => {
  const row = buildNotificationRow({
    agencyId: AGENCY,
    userId: USER,
    type: "training.assigned",
    title: "t",
    body: "b",
    deepLink: "/training/x",
  });
  assert.ok(!("entity_type" in row));
  assert.ok(!("entity_id" in row));
  assert.ok(!("dedupe_key" in row));
});

test("unreadCount counts only rows with no read_at", () => {
  const rows = [
    row({ id: "a", read_at: null }),
    row({ id: "b", read_at: "2026-09-13T13:00:00.000Z" }),
    row({ id: "c", read_at: null }),
  ];
  assert.equal(unreadCount(rows), 2);
  assert.ok(isUnread(rows[0]));
  assert.ok(!isUnread(rows[1]));
});

test("markOneRead stamps only the matching row", () => {
  const now = "2026-09-13T14:00:00.000Z";
  const rows = [
    row({ id: "a", read_at: null }),
    row({ id: "b", read_at: null }),
    row({ id: "c", read_at: "2026-09-12T00:00:00.000Z" }),
  ];
  const next = markOneRead(rows, "b", now);
  assert.equal(next[0].read_at, null);
  assert.equal(next[1].read_at, now);
  assert.equal(next[2].read_at, "2026-09-12T00:00:00.000Z");
  // input untouched (no mutation)
  assert.equal(rows[1].read_at, null);
});

test("markAllRead stamps every unread row and keeps existing stamps", () => {
  const now = "2026-09-13T14:00:00.000Z";
  const rows = [
    row({ id: "a", read_at: null }),
    row({ id: "b", read_at: null }),
    row({ id: "c", read_at: "2026-09-12T00:00:00.000Z" }),
  ];
  const next = markAllRead(rows, now);
  assert.equal(next[0].read_at, now);
  assert.equal(next[1].read_at, now);
  assert.equal(next[2].read_at, "2026-09-12T00:00:00.000Z");
  assert.equal(unreadCount(next), 0);
});

test("deep links are well-formed app routes", () => {
  for (const t of NOTIFICATION_TYPES) {
    const meta = metaForType(t);
    assert.ok(meta.label.length > 0, t);
  }
  assert.ok(isWellFormedDeepLink("/checklists/abc"));
  assert.ok(isWellFormedDeepLink("/training/x"));
  assert.ok(isWellFormedDeepLink("/certificates/1"));
  assert.ok(isWellFormedDeepLink("/meds/2"));
  assert.ok(!isWellFormedDeepLink("checklists/abc"), "relative rejected");
  assert.ok(!isWellFormedDeepLink("https://evil.example/x"), "absolute URL rejected");
  assert.ok(!isWellFormedDeepLink("/x y"), "spaces rejected");
});

test("sortNotifications orders unread first, then newest", () => {
  const older = row({ id: "older", read_at: null, created_at: "2026-09-13T10:00:00.000Z" });
  const newer = row({ id: "newer", read_at: null, created_at: "2026-09-13T11:00:00.000Z" });
  const read = row({
    id: "read",
    read_at: "2026-09-13T12:00:00.000Z",
    created_at: "2026-09-13T12:30:00.000Z",
  });
  const sorted = sortNotifications([read, older, newer]);
  assert.deepEqual(
    sorted.map((r) => r.id),
    ["newer", "older", "read"],
  );
});

test("delegation payloads name template and individual and dedupe per (assignment, user)", () => {
  const review = buildNotificationRow(
    delegationReviewReadyPayload({
      agencyId: AGENCY,
      userId: USER,
      assignmentId: ASSIGNMENT,
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
    }),
  );
  assert.equal(review.type, "delegation.review_ready");
  assert.equal(review.title, "Delegation ready for review");
  assert.ok((review.body as string).includes("G-Tube Feedings"));
  assert.ok((review.body as string).includes("Ellis"));
  assert.equal(review.deep_link, "/delegations/templates");
  assert.ok(isWellFormedDeepLink(review.deep_link as string));
  assert.equal(review.entity_type, "delegation_assignment");
  assert.equal(review.entity_id, ASSIGNMENT);

  const published = buildNotificationRow(
    delegationPublishedPayload({
      agencyId: AGENCY,
      userId: USER,
      assignmentId: ASSIGNMENT,
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
    }),
  );
  assert.equal(published.type, "delegation.published");
  assert.equal(published.title, "New delegation training to review");
  assert.ok((published.body as string).includes("G-Tube Feedings"));
  assert.ok((published.body as string).includes("Ellis"));
  assert.ok((published.body as string).toLowerCase().includes("sign"));
  assert.equal(published.deep_link, "/delegations/templates");
  assert.ok(isWellFormedDeepLink(published.deep_link as string));

  const overdue = buildNotificationRow(
    delegationAckOverduePayload({
      agencyId: AGENCY,
      userId: USER,
      assignmentId: ASSIGNMENT,
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
      daysOverdue: 4,
    }),
  );
  assert.equal(overdue.type, "delegation.ack_overdue");
  assert.equal(overdue.title, "Delegation acknowledgment overdue");
  assert.ok((overdue.body as string).includes("4 days"));
  assert.equal(overdue.deep_link, "/delegations/templates");
  assert.ok(isWellFormedDeepLink(overdue.deep_link as string));

  // unique dedupe per (assignment, user); types are distinct events
  const sameAgain = buildNotificationRow(
    delegationReviewReadyPayload({
      agencyId: AGENCY,
      userId: USER,
      assignmentId: ASSIGNMENT,
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
    }),
  );
  assert.equal(review.dedupe_key, sameAgain.dedupe_key, "same event dedupes");

  const otherUser = buildNotificationRow(
    delegationReviewReadyPayload({
      agencyId: AGENCY,
      userId: "00000000-0000-4000-8000-000000000003",
      assignmentId: ASSIGNMENT,
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
    }),
  );
  assert.notEqual(review.dedupe_key, otherUser.dedupe_key, "different user differs");

  const otherAssignment = buildNotificationRow(
    delegationReviewReadyPayload({
      agencyId: AGENCY,
      userId: USER,
      assignmentId: "00000000-0000-4000-8000-000000000051",
      templateName: "G-Tube Feedings",
      individualName: "Ellis",
    }),
  );
  assert.notEqual(review.dedupe_key, otherAssignment.dedupe_key, "different assignment differs");

  assert.notEqual(review.dedupe_key, published.dedupe_key, "different types differ");
  assert.notEqual(published.dedupe_key, overdue.dedupe_key, "different types differ");
});

test("a missing Shift note opens that person's notes", async () => {
  const { notificationDestination, notificationPage, shiftNoteDeepLink } = await import("./notify");
  const link = shiftNoteDeepLink("person-1");
  assert.equal(link, "/plans/person-1#chart-shift-notes");
  assert.equal(notificationPage(link), "Individuals");
  assert.deepEqual(notificationDestination(link), {
    page: "Individuals",
    individualId: "person-1",
    hash: "#chart-shift-notes",
  });
  assert.equal(notificationDestination("/plans")?.individualId, null);
  assert.equal(notificationDestination("/plans/person-1#<bad>")?.hash, null);
});

test("expiring medication-order notifications open the orders worklist", async () => {
  const { notificationPage } = await import("./notify");
  assert.equal(notificationPage("/medication-orders"), "Medication orders");
});

test("candidate submissions reach HR's bell and open Employee Hub", async () => {
  const { notificationPage } = await import("./notify");
  assert.ok(NOTIFICATION_TYPES.includes("candidate.submitted"));
  assert.ok(isNotificationType("candidate.submitted"));
  assert.equal(metaForType("candidate.submitted").label, "Candidate application received");
  assert.equal(metaForType("candidate.submitted").status, "pending");
  // T263: the cover sheet's two events ride the same machinery.
  assert.ok(isNotificationType("cover_sheet.manager_requested"));
  assert.ok(isNotificationType("cover_sheet.completed"));
  assert.equal(metaForType("cover_sheet.completed").label, "Applicant cover sheet complete");
  assert.equal(notificationPage("/hub/candidates"), "Employee Hub");
});

test("open-shift notifications open the Employee Hub", async () => {
  const { notificationPage } = await import("./notify");
  for (const t of ["hr.open_shift_posted", "hr.open_shift_bid", "hr.open_shift_picked_up", "hr.open_shift_approved", "hr.open_shift_denied"]) {
    assert.ok(isNotificationType(t), t);
  }
  assert.equal(notificationPage("/hub/open-shifts"), "Employee Hub");
});

test("weekly overtime: approaching from 36h, flagged only past 41h", async () => {
  const { weeklyHoursStatus } = await import("../../data/hr");
  assert.equal(weeklyHoursStatus(35.9), "ok");
  assert.equal(weeklyHoursStatus(36), "approaching");
  assert.equal(weeklyHoursStatus(40.5), "approaching", "30 minutes over is ignored");
  assert.equal(weeklyHoursStatus(41), "approaching", "exactly 41 is not flagged");
  assert.equal(weeklyHoursStatus(41.25), "overtime");
});

test("approaching-overtime notices reach the staff member and managers separately", async () => {
  const { overtimeApproachingPayload } = await import("./notify");
  const self = overtimeApproachingPayload({ agencyId: "a", userId: "u", staffId: "u", staffName: "Alex", hoursWorked: 37.5, weekLabel: "2026-09-27", forStaffMember: true });
  const hm = overtimeApproachingPayload({ agencyId: "a", roleKey: "house_manager", staffId: "u", staffName: "Alex", hoursWorked: 37.5, weekLabel: "2026-09-27", forStaffMember: false });
  assert.ok(self.body.startsWith("You're at 37.5h"));
  assert.ok(hm.body.startsWith("Alex is at 37.5h"));
  assert.notEqual(self.dedupeKey, hm.dedupeKey);
});

test("groupNotifications collapses same-type/same-entity repeats into one counted group (batches 51/52/58)", () => {
  const flood = Array.from({ length: 12 }, (_, i) =>
    row({
      id: `prn-${i}`,
      type: "med.prn_repeat",
      title: "PRN follow-up still open",
      entity_type: "medication",
      entity_id: MED,
      read_at: i < 2 ? "2026-10-31T10:00:00.000Z" : null,
    }),
  );
  const other = row({ id: "other", type: "training.assigned", entity_type: "training", entity_id: TRAINING });
  const noEntity = row({ id: "plain", type: "message.received", entity_type: null, entity_id: null });
  const noEntity2 = row({ id: "plain-2", type: "message.received", entity_type: null, entity_id: null });
  const groups = groupNotifications([...flood, other, noEntity, noEntity2]);
  assert.equal(groups.length, 4);
  const prn = groups[0];
  assert.equal(prn.rows.length, 12);
  assert.equal(prn.head.id, "prn-0");
  assert.equal(prn.unreadCount, 10);
  // Every member survives grouping — read state stays per-notice.
  assert.deepEqual(
    groups.flatMap((g) => g.rows.map((r) => r.id)).sort(),
    [...flood, other, noEntity, noEntity2].map((r) => r.id).sort(),
  );
  // Different entity or different type never merges.
  const twoMeds = groupNotifications([
    row({ id: "m1", type: "med.prn_repeat", entity_type: "medication", entity_id: MED }),
    row({ id: "m2", type: "med.prn_repeat", entity_type: "medication", entity_id: "another-med" }),
    row({ id: "m3", type: "med.unrecorded", entity_type: "medication", entity_id: MED }),
  ]);
  assert.equal(twoMeds.length, 3);
  // Singletons keep their own row identity.
  assert.equal(groupNotifications([other])[0].rows.length, 1);
});

test("unread badge text is capped at 99+ on every bell (mobile remainders: 177 vs 99+)", () => {
  assert.equal(unreadBadgeText(0), "");
  assert.equal(unreadBadgeText(-3), "");
  assert.equal(unreadBadgeText(Number.NaN), "");
  assert.equal(unreadBadgeText(1), "1");
  assert.equal(unreadBadgeText(99), "99");
  assert.equal(unreadBadgeText(100), "99+");
  assert.equal(unreadBadgeText(177), "99+");
  assert.equal(unreadBadgeText(12.7), "12");
});

test("T663: an event report notice names its report, whatever its stored link says", async () => {
  const { eventReportNoticeId } = await import("./notify");
  const notice = { type: "incident.followup", deep_link: "/plans/person-1", entity_type: "ger_report", entity_id: "ger-1" };
  // Rows already stored (local, hosted, and the database sweep) link to the chart.
  assert.equal(eventReportNoticeId(notice), "ger-1");
  assert.equal(eventReportNoticeId({ ...notice, entity_type: "incident" }), null);
  assert.equal(eventReportNoticeId({ ...notice, entity_id: null }), null);
  assert.equal(eventReportNoticeId({ ...notice, type: "consent.missing", entity_type: "consent" }), null);
});

test("T663: no notice ever shows a raw code as its label", () => {
  for (const type of ["document.extraction_ready", "document.extraction_approved", "document.item_activated"] as const) {
    assert.ok(NOTIFICATION_TYPES.includes(type), `${type} is a known type`);
    assert.doesNotMatch(metaForType(type).label, /[._]/);
  }
  // A type newer than this build still reads as words.
  assert.equal(metaForType("something.brand_new" as never).label, "Update");
});

test("T663: consent notices about different people fold into one row per kind", () => {
  const missing = Array.from({ length: 5 }, (_, i) =>
    row({ id: `c-${i}`, type: "consent.missing", title: "Consent needs attention", body: `Person ${i}: Service consent — Missing.`, deep_link: "/consents", entity_type: "consent", entity_id: `consent-${i}`, read_at: i === 0 ? "2026-10-31T10:00:00.000Z" : null }),
  );
  const expiring = row({ id: "x-1", type: "consent.expiring", title: "Consent expiring soon", deep_link: "/consents", entity_type: "consent", entity_id: "consent-9" });
  const event = row({ id: "ger", type: "incident.followup", entity_type: "ger_report", entity_id: "ger-1" });
  const groups = groupNotifications([missing[0], expiring, ...missing.slice(1), event]);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].rows.length, 5);
  assert.equal(groups[0].unreadCount, 4);
  assert.equal(groups[0].head.title, "Consents need attention");
  assert.doesNotMatch(groups[0].head.body, /Person 0/, "the summary never names just one person");
  assert.equal(groups[0].head.deep_link, "/consents");
  assert.equal(groups[0].rows[0].body, missing[0].body, "each notice keeps its own words");
  // One consent notice is not a summary.
  assert.equal(groups[1].head.title, "Consent expiring soon");
  assert.equal(groups[2].head.id, "ger");
});
