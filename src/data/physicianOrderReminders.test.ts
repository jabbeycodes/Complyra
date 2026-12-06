/**
 * Intake Phase 4 — physician order reminders and Audit Me (local API).
 * Parity with supabase/tests/physician_order_reminders.sql.
 *
 * Run: node --import tsx --test src/data/physicianOrderReminders.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
} from "./seed";
import * as appTypes from "./types";
import { reminderBand, operatingRulesFrom } from "./rules";
import { buildTimeline } from "./deadlineTimeline";
import { emptyPhysician, defaultLetterText } from "./physicianOrderLetter";
import { auditSourceRecords, selectAuditSources } from "./auditSourceRecords";
import { NOTIFICATION_TYPES, metaForType, notificationDestination } from "../features/notifications/notify";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD_VALUE });
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const renewal = s.db.clinicalRenewals.find(
    (r) => r.individualId === individual.id && r.kind === "physician_orders",
  )!;
  // Only this renewal matters for the assertions below.
  for (const r of s.db.clinicalRenewals) {
    if (r.kind === "physician_orders" && r.id !== renewal.id) r.nextDueOn = "2030-01-01";
  }
  return { s, api, individual, renewal };
}

const physicianNotices = (s: MemoryStore) =>
  (s.db.notifications ?? []).filter((n) => n.type.startsWith("physician_order."));

test("reminder bands match the SQL mirror", () => {
  assert.equal(reminderBand(20, [30, 14, 7]), 30);
  assert.equal(reminderBand(5, [30, 14, 7]), 7);
  assert.equal(reminderBand(45, [30, 14, 7]), null);
  assert.equal(reminderBand(-1, [30, 14, 7]), null);
});

test("the follow-up setting defaults to 14 days and reads agency overrides", () => {
  assert.equal(operatingRulesFrom(null).orderSignatureFollowupDays, 14);
  assert.equal(
    operatingRulesFrom([{ key: "expirations.order_signature_followup_days", value: 21, lock: "agency", source: "agency" }])
      .orderSignatureFollowupDays,
    21,
  );
});

test("the bell knows the three physician order notice types and routes to the chart renewals", () => {
  for (const type of ["physician_order.due_soon", "physician_order.overdue", "physician_order.signature_pending"] as const) {
    assert.ok(NOTIFICATION_TYPES.includes(type), type);
    assert.notEqual(metaForType(type).label, type, `${type} has a label`);
  }
  assert.deepEqual(notificationDestination("/plans/p1#annuals-heading"), {
    page: "Individuals",
    individualId: "p1",
    hash: "#annuals-heading",
  });
});

test("due-soon reminder fires once per band; overdue once per cycle", async () => {
  const { s, api, renewal } = await setup();
  renewal.nextDueOn = "2026-12-21";
  await api.sweepPhysicianOrderReminders("2026-12-01");
  await api.sweepPhysicianOrderReminders("2026-12-01");
  const due = physicianNotices(s).filter((n) => n.type === "physician_order.due_soon");
  assert.ok(due.length > 0, "managers are told");
  assert.ok(due.every((n) => n.dedupeKey.includes(":2026-12-21:30:")), "20 days out is the 30-day band");
  const perUser = new Set(due.map((n) => n.userId));
  assert.equal(due.length, perUser.size, "a second sweep the same day adds nothing");
  assert.ok(due[0].deepLink.endsWith("#annuals-heading"));

  await api.sweepPhysicianOrderReminders("2026-12-15");
  assert.ok(physicianNotices(s).some((n) => n.dedupeKey.includes(":2026-12-21:7:")), "the 7-day band fires later");

  renewal.nextDueOn = "2026-11-20";
  await api.sweepPhysicianOrderReminders("2026-12-01");
  await api.sweepPhysicianOrderReminders("2026-12-02");
  const overdue = physicianNotices(s).filter((n) => n.type === "physician_order.overdue");
  assert.equal(overdue.length, perUser.size, "overdue notice once per person per cycle");
});

test("an unsigned printed letter gets a follow-up each period, and Audit Me lists it", async () => {
  const { s, api, individual, renewal } = await setup();
  renewal.nextDueOn = "2030-01-01";
  const letter = await api.savePhysicianOrderRequest({
    requestId: null,
    individualId: individual.id,
    physician: emptyPhysician(),
    letter: defaultLetterText({ name: "Sam", title: "PM", agencyName: "Evergreen Care" }),
    items: [{ category: "supply", description: "Wipes" }],
  });
  await api.markPhysicianOrderRequestPrinted(letter.id);
  s.db.physicianOrderRequests!.find((r) => r.id === letter.id)!.printedAt = "2026-11-10T21:00:00Z";

  await api.sweepPhysicianOrderReminders("2026-11-20");
  assert.equal(physicianNotices(s).length, 0, "inside the 14-day window: no reminder");
  await api.sweepPhysicianOrderReminders("2026-12-01");
  const first = physicianNotices(s).filter((n) => n.type === "physician_order.signature_pending").length;
  assert.ok(first > 0, "past the window: managers are reminded");
  await api.sweepPhysicianOrderReminders("2026-12-08");
  assert.equal(
    physicianNotices(s).filter((n) => n.type === "physician_order.signature_pending").length,
    first * 2,
    "the reminder repeats each follow-up period while unsigned",
  );

  const open = await api.listOpenPhysicianOrderLetters();
  assert.deepEqual(open, [{ id: letter.id, individualId: individual.id, printedOn: "2026-11-10", followUpOn: "2026-11-24" }]);

  const timeline = buildTimeline({
    now: new Date("2026-12-01T18:00:00Z"),
    certificates: [], trainings: [], planRenewals: [], checklists: [], medications: [], correctiveActions: [],
    providerRecertification: null,
    physicianOrderLetters: open.map((row) => ({ ...row, individualName: "Ellis Hart", siteName: "Cedar House" })),
  });
  const item = timeline.find((row) => row.kind === "physician-letter")!;
  assert.equal(item.urgency, "overdue");
  assert.equal(item.dueOn, "2026-11-24");
  assert.equal(item.deepLink, `/plans/${individual.id}#annuals-heading`);

  const records = auditSourceRecords({
    actions: [], certs: [], clearance: [], checklists: [], snapshots: [], staff: [], sites: [], requirements: [],
    individuals: [{ id: individual.id, name: "Ellis Hart", site: "Cedar House", siteId: individual.siteId } as never],
    physicianOrderLetters: open,
  } as never);
  assert.equal(selectAuditSources(records, [item.id]).length, 1, "Audit Me can open the letter's source record");

  // Uploading the signed copy closes it: no further reminders, off Audit Me.
  await api.uploadRenewalEvidence({
    renewalId: renewal.id,
    evidenceKind: "physician_orders",
    documentTitle: "Signed physician orders 2026-11-30",
    uploadedOn: "2026-11-30",
    file: new File(["%PDF-1.4"], "signed.pdf", { type: "application/pdf" }),
    mode: "renewal",
  });
  await api.recordPhysicianOrderSigned(letter.id, "2026-11-30");
  assert.deepEqual(await api.listOpenPhysicianOrderLetters(), []);
  const before = physicianNotices(s).length;
  await api.sweepPhysicianOrderReminders("2026-12-30");
  assert.equal(physicianNotices(s).filter((n) => n.type === "physician_order.signature_pending").length, first * 2);
  assert.ok(physicianNotices(s).length >= before);
});
