import { test } from "node:test";
import assert from "node:assert/strict";
import type {
  StaffTrainingProfile,
  TrainingCountersignature,
  TrainingRequirementView,
  TrainingSession,
  TrainingSignoff,
} from "../../data/types";
import {
  buildSheetSnapshot,
  pipelineBuckets,
  pipelineCounts,
  recordIsIntact,
  snapshotHash,
  summarizeSheet,
  validateSessionInput,
} from "./inHomeSheet";
import {
  DEFAULT_ACKNOWLEDGMENT_TEXT,
  builtInTemplate,
  individualResources,
  normalizeTemplateInput,
  renderTemplateTitle,
} from "./inHomeTemplate";
import { TRAINING_TOPIC_BY_ID, individualChecklistTopics, siteChecklistTopics } from "./topics";
import { trainingDueOnFrom } from "./gate";
import { individualColumnPages, lineCellText } from "../../pdf/inHomeTrainingPdf";

// Fictional people and places only.
const STAFF = "staff-ava";
const SITE = "site-maple";

function line(topicId: string, n: number, individual?: { id: string; name: string }): TrainingRequirementView {
  const topic = TRAINING_TOPIC_BY_ID[topicId];
  return {
    id: `req-${n}`,
    agencyId: "agency-1",
    userId: STAFF,
    topicId,
    individualId: individual?.id ?? null,
    siteId: SITE,
    source: "checklist",
    planVersionId: null,
    delegationId: null,
    status: "pending",
    dueOn: "2026-12-20",
    createdAt: "2026-12-01T00:00:00Z",
    topicTitle: individual ? topic.title.replaceAll("[Individual]", individual.name) : topic.title,
    section: topic.section,
    perIndividual: Boolean(individual),
    individualName: individual?.name ?? null,
    signoff: null,
    resolvedStatus: "pending",
  };
}

function signoff(req: TrainingRequirementView, extra: Partial<TrainingSignoff> = {}): TrainingRequirementView {
  return {
    ...req,
    resolvedStatus: extra.na ? "waived_na" : "complete",
    signoff: {
      id: `so-${req.id}`,
      requirementId: req.id,
      initials: "AR",
      signedOn: "2026-12-03",
      signoffVersion: 1,
      na: false,
      naReason: null,
      trainerName: "Bo Trainer",
      trainerUserId: "trainer-bo",
      signedByUserId: STAFF,
      selfTraining: false,
      method: null,
      hoursTotal: 0,
      hoursWithHm: 0,
      competencyText: null,
      observerName: null,
      observerSignature: null,
      evidenceRef: null,
      renewalRule: null,
      nextDueOn: null,
      createdAt: "2026-12-03T10:00:00Z",
      ...extra,
    },
  };
}

function session(hours: number, hm: number, date = "2026-12-02"): TrainingSession {
  return {
    id: `s-${date}-${hours}`,
    agencyId: "agency-1",
    userId: STAFF,
    siteId: SITE,
    sessionDate: date,
    hours,
    hoursWithHm: hm,
    trainerUserId: "trainer-bo",
    trainerName: "Bo Trainer",
    sessionType: "hands-on",
    notes: null,
    recordedByUserId: "trainer-bo",
    createdAt: `${date}T12:00:00Z`,
    voidedAt: null,
    voidReason: null,
  };
}

const PEOPLE = [
  { id: "ind-1", name: "Rowan Pike" },
  { id: "ind-2", name: "Juno Hale" },
];

function allLines(): TrainingRequirementView[] {
  let n = 0;
  const out = siteChecklistTopics().map((topic) => line(topic.id, ++n));
  for (const person of PEOPLE) {
    for (const topic of individualChecklistTopics()) out.push(line(topic.id, ++n, person));
  }
  return out;
}

function profile(
  requirements: TrainingRequirementView[],
  extra: Partial<StaffTrainingProfile> = {},
): StaffTrainingProfile {
  return {
    userId: STAFF,
    fullName: "Ava Reyes",
    siteNames: ["Maple House"],
    individualNames: PEOPLE.map((p) => ({ id: p.id, fullName: p.name })),
    requirements,
    countersignatures: [],
    hoursTotal: 0,
    hoursWithHm: 0,
    counts: { required: requirements.length, complete: 0, pending: requirements.length, overdue: 0, waived: 0 },
    clearedForInRatio: false,
    gateReasons: [],
    certificates: [],
    ...extra,
  };
}

function counter(extra: Partial<TrainingCountersignature> = {}): TrainingCountersignature {
  return {
    id: "cs-1",
    agencyId: "agency-1",
    userId: STAFF,
    siteId: SITE,
    staffSignatureName: null,
    staffSignatureMark: null,
    staffSignedAt: null,
    hmSignatureName: null,
    hmSignatureMark: null,
    hmSignedAt: null,
    ...extra,
  };
}

test("every individualized item exists once per Individual, independently", () => {
  const sheet = summarizeSheet(profile(allLines()), SITE, "Maple House", "2026-12-06");
  assert.equal(sheet.individuals.length, 2);
  for (const person of sheet.individuals) assert.equal(person.total, 12);
  assert.equal(sheet.missingIndividualAcks, 24);
  assert.equal(sheet.status, "not_started");
  assert.equal(sheet.ready, false);
});

test("a blank never counts as complete; N/A with a reason does", () => {
  const lines = allLines();
  const done = lines.map((row, i) => (i === 0 ? signoff(row, { na: true, naReason: "No vehicle at this home" }) : i === 1 ? row : signoff(row)));
  const sheet = summarizeSheet(profile(done), SITE, "Maple House", "2026-12-06");
  assert.equal(sheet.resolvedLines, lines.length - 1);
  assert.equal(sheet.status, "in_progress");
  assert.equal(sheet.naAwaitingReview, 1, "the staff member's own N/A waits for HM review");
  assert.ok(sheet.readinessReasons.some((r) => r.includes("not acknowledged")));
});

test("status moves ready_to_sign → submitted → approved, and readiness needs both signatures", () => {
  const done = allLines().map((row) => signoff(row));
  const sessions = [session(12, 6), session(8, 2, "2026-12-03")];
  const ready = summarizeSheet(profile(done, { sessions }), SITE, "Maple House", "2026-12-06");
  assert.equal(ready.status, "ready_to_sign");
  assert.equal(ready.hoursTotal, 20);
  assert.equal(ready.hoursWithHm, 8);
  assert.deepEqual(ready.readinessReasons, ["Employee signature missing", "House Manager signature missing"]);

  const submitted = summarizeSheet(
    profile(done, { sessions, countersignatures: [counter({ staffSignedAt: "2026-12-04T15:00:00Z" })] }),
    SITE,
    "Maple House",
    "2026-12-06",
  );
  assert.equal(submitted.status, "submitted");

  const approved = summarizeSheet(
    profile(done, {
      sessions,
      countersignatures: [counter({ staffSignedAt: "2026-12-04T15:00:00Z", hmSignedAt: "2026-12-05T09:00:00Z" })],
    }),
    SITE,
    "Maple House",
    "2026-12-06",
  );
  assert.equal(approved.status, "approved");
  assert.equal(approved.ready, true);
  assert.equal(approved.firstTrainingDate, "2026-12-02");
});

test("D55: hours never enter readiness — a 2-hour sheet with everything else done is ready", () => {
  const done = allLines().map((row) => signoff(row));
  const sheet = summarizeSheet(
    profile(done, {
      sessions: [session(2, 0)],
      countersignatures: [counter({ staffSignedAt: "2026-12-04T15:00:00Z", hmSignedAt: "2026-12-05T09:00:00Z" })],
    }),
    SITE,
    "Maple House",
    "2026-12-06",
  );
  assert.equal(sheet.hoursTotal, 2, "recorded hours still compute");
  assert.equal(sheet.ready, true);
  assert.deepEqual(sheet.readinessReasons, []);
  assert.ok(!pipelineBuckets(sheet).some((b) => /hour/.test(b)), "no hours bucket");
});

test("D55: an unready sheet's reasons never name hours", () => {
  const sheet = summarizeSheet(profile(allLines()), SITE, "Maple House", "2026-12-06");
  assert.equal(sheet.ready, false);
  assert.ok(!sheet.readinessReasons.some((r) => /hour/i.test(r)));
});

test("voided sessions do not count", () => {
  const voided = { ...session(10, 5), voidedAt: "2026-12-03T00:00:00Z", voidReason: "Logged twice" };
  const sheet = summarizeSheet(profile(allLines(), { sessions: [voided, session(2, 0)] }), SITE, "Maple House", "2026-12-06");
  assert.equal(sheet.hoursTotal, 2);
});

test("a returned sheet reads as returned until re-signed", () => {
  const sheet = summarizeSheet(
    profile(allLines(), {
      returns: [
        {
          id: "r1",
          agencyId: "agency-1",
          userId: STAFF,
          siteId: SITE,
          reason: "Hours do not match the schedule",
          requirementIds: [],
          returnedByUserId: "hm-1",
          returnedByName: "Kai Mercer",
          returnedAt: "2026-12-05T10:00:00Z",
          resolvedAt: null,
        },
      ],
    }),
    SITE,
    "Maple House",
    "2026-12-06",
  );
  assert.equal(sheet.status, "returned");
  assert.ok(pipelineBuckets(sheet).includes("returned"));
});

test("pipeline counts bucket every sheet", () => {
  const notStarted = summarizeSheet(profile(allLines()), SITE, "Maple House", "2026-12-06");
  const counts = pipelineCounts([notStarted]);
  assert.equal(counts.awaiting_training, 1);
  assert.ok(!("hours_short" in counts), "D55: no outstanding-hours bucket");
  assert.equal(counts.missing_individual, 1);
  assert.equal(counts.approved, 0);
});

test("overdue when the due date passes before approval", () => {
  const sheet = summarizeSheet(profile(allLines()), SITE, "Maple House", "2026-12-21");
  assert.equal(sheet.overdue, true);
});

test("frozen snapshots hash stably and detect tampering", async () => {
  const done = allLines().map((row) => signoff(row));
  const sheet = summarizeSheet(
    profile(done, { countersignatures: [counter({ staffSignedAt: "2026-12-04T15:00:00Z", hmSignedAt: "2026-12-05T09:00:00Z" })] }),
    SITE,
    "Maple House",
    "2026-12-06",
  );
  const snapshot = buildSheetSnapshot({ sheet, agencyName: "Cedar Valley Supports", templateVersion: 2, acknowledgmentText: DEFAULT_ACKNOWLEDGMENT_TEXT });
  const hash = await snapshotHash(snapshot);
  assert.equal(hash, await snapshotHash(JSON.parse(JSON.stringify(snapshot))));
  const record = { id: "rec", agencyId: "agency-1", userId: STAFF, siteId: SITE, version: 1, snapshot, contentHash: hash, approvedByUserId: "hm-1", approvedAt: "2026-12-05T09:00:00Z" };
  assert.equal(await recordIsIntact(record), true);
  assert.equal(await recordIsIntact({ ...record, snapshot: { ...snapshot, hoursTotal: 99 } }), false);
});

test("session input validation", () => {
  const ok = { sessionDate: "2026-12-05", hours: 4, hoursWithHm: 2, trainerUserId: "t" };
  validateSessionInput(ok, "2026-12-06");
  assert.throws(() => validateSessionInput({ ...ok, sessionDate: "2026-12-07" }, "2026-12-06"), /future/);
  assert.throws(() => validateSessionInput({ ...ok, hoursWithHm: 5 }, "2026-12-06"), /exceed/);
  assert.throws(() => validateSessionInput({ ...ok, trainerUserId: "" }, "2026-12-06"), /trainer/);
  assert.throws(() => validateSessionInput({ ...ok, hours: 13 }, "2026-12-06"), /at most/);
});

test("template: agency policy refs and wording, never hard-coded numbers", () => {
  const callIn = siteChecklistTopics().find((t) => t.policyKey === "call_in");
  assert.ok(callIn, "call-in item cites a policy key");
  assert.ok(!/LPMM/i.test(callIn!.title), "no agency policy numbers in Complyrer's wording");
  const base = renderTemplateTitle(callIn!, builtInTemplate("a"));
  assert.equal(base, callIn!.title);
  const withRef = renderTemplateTitle(callIn!, { policyRefs: { call_in: "HR-7" }, itemWording: {} });
  assert.ok(withRef.endsWith("(HR-7)"));
  const sixOne = individualChecklistTopics()[0];
  const worded = renderTemplateTitle(sixOne, { policyRefs: {}, itemWording: { [sixOne.id]: "Meet [Individual]" } }, "Rowan Pike");
  assert.equal(worded, "Meet Rowan Pike");
  assert.throws(() => normalizeTemplateInput({ policyRefs: {}, itemWording: {}, acknowledgmentText: "too short" }), /20 characters/);
  assert.throws(() => normalizeTemplateInput({ policyRefs: { nope: "x" }, itemWording: {}, acknowledgmentText: DEFAULT_ACKNOWLEDGMENT_TEXT }), /Unknown policy/);
});

test("every individualized item links to chart material", () => {
  for (const topic of individualChecklistTopics()) assert.ok(individualResources(topic.id).length > 0, topic.id);
});

test("completion window rule sets the due date", () => {
  assert.equal(trainingDueOnFrom(null, "2026-12-06"), "2026-12-20");
  assert.equal(trainingDueOnFrom([{ key: "training.complete_within_days", value: 30 } as never], "2026-12-06"), "2027-01-05");
});

test("PDF: individual columns split into pages and cells are never blank", () => {
  assert.deepEqual(individualColumnPages([1, 2, 3, 4, 5, 6], 4), [[1, 2, 3, 4], [5, 6]]);
  assert.equal(lineCellText(undefined), "—");
  assert.equal(
    lineCellText({ requirementId: "r", topicId: "t", section: 6, title: "x", individualId: null, individualName: null, initials: null, acknowledgedAt: null, signedOn: null, na: false, naReason: null, naByStaff: false, trainerName: null, hours: 0 }),
    "Pending",
  );
});
