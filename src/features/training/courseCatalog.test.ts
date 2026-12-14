/**
 * T269 — the catalog's pure rules (courseCatalog.ts) and their seam into the
 * in-ratio gate and the MAR lock message.
 *
 * Run: node --import tsx --test src/features/training/courseCatalog.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  completionHours,
  completionRefusal,
  courseRowsFor,
  creditFor,
  formatCreditHours,
  validateCompletionDate,
  validateCourseInput,
} from "./courseCatalog";
import { evaluateInRatioGate } from "./gate";
import { MED_ADMIN_CLEARANCE_MESSAGE, medAdminClearanceMessage } from "../../data/medClearance";
import type {
  TrainingCourse,
  TrainingCourseAssignment,
  TrainingCourseCompletion,
} from "../../data/types";

const TODAY = "2026-12-14";

function course(over: Partial<TrainingCourse> = {}): TrainingCourse {
  return {
    id: "c1",
    agencyId: "a1",
    title: "Course",
    description: "",
    category: "General",
    creditHours: 4,
    deliveryType: "self_paced",
    status: "published",
    createdByUserId: "admin",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    publishedAt: "2026-12-01T00:00:00Z",
    archivedAt: null,
    ...over,
  };
}

function completion(over: Partial<TrainingCourseCompletion> = {}): TrainingCourseCompletion {
  return {
    id: "x1",
    agencyId: "a1",
    courseId: "c1",
    userId: "u1",
    completedOn: TODAY,
    courseTitle: "Course",
    deliveryType: "self_paced",
    hoursCredited: 4,
    hoursWithHm: 0,
    trainerUserId: null,
    trainerName: null,
    attestation: "yes",
    recordedByUserId: "u1",
    recordedByName: "U",
    recordedAt: `${TODAY}T10:00:00Z`,
    voidedAt: null,
    voidedByUserId: null,
    voidReason: null,
    ...over,
  };
}

test("validateCourseInput: title, hours in quarter hours up to 40, a delivery type", () => {
  const ok = validateCourseInput({
    title: "  CPR  ",
    description: " x ",
    category: " ",
    creditHours: 3.75,
    deliveryType: "in_person",
  });
  assert.deepEqual(ok, {
    id: undefined,
    title: "CPR",
    description: "x",
    category: "General",
    creditHours: 3.75,
    deliveryType: "in_person",
  });
  const base = { title: "T", description: "", category: "G", deliveryType: "hm_led" as const };
  assert.throws(() => validateCourseInput({ ...base, title: " ", creditHours: 1 }), /title/);
  for (const bad of [0, -1, 40.25, 1.1, Number.NaN]) {
    assert.throws(() => validateCourseInput({ ...base, creditHours: bad }), /between 0\.25 and 40/, String(bad));
  }
  assert.equal(validateCourseInput({ ...base, creditHours: 40 }).creditHours, 40);
  assert.throws(
    () => validateCourseInput({ ...base, creditHours: 1, deliveryType: "webinar" as never }),
    /how the course is delivered/,
  );
});

test("validateCompletionDate: no future days, within the last year", () => {
  assert.equal(validateCompletionDate(TODAY, TODAY), TODAY);
  assert.throws(() => validateCompletionDate("2026-12-15", TODAY), /future/);
  assert.throws(() => validateCompletionDate("2025-12-01", TODAY), /last year/);
  assert.throws(() => validateCompletionDate("", TODAY), /Choose the day/);
});

test("creditFor: only an HM-led course credits hours with the House Manager", () => {
  assert.deepEqual(creditFor(course({ deliveryType: "hm_led", creditHours: 8 })), { hoursCredited: 8, hoursWithHm: 8 });
  assert.deepEqual(creditFor(course({ deliveryType: "in_person", creditHours: 3 })), { hoursCredited: 3, hoursWithHm: 0 });
  assert.deepEqual(creditFor(course({ deliveryType: "self_paced", creditHours: 2 })), { hoursCredited: 2, hoursWithHm: 0 });
});

test("completionRefusal: who may record which delivery type", () => {
  const base = { actorUserId: "hm", actorRoleKey: "house_manager", actorCanRecordAttendance: true, staffUserId: "dsp" };
  // Self-paced: only the staff member themselves.
  assert.equal(completionRefusal({ ...base, course: course(), actorUserId: "dsp", actorRoleKey: "dsp", actorCanRecordAttendance: false }), null);
  assert.match(completionRefusal({ ...base, course: course() }) ?? "", /completed by the staff member themselves/);
  // HM-led: the House Manager who led it, never for themselves; an RN cannot.
  const hmLed = course({ deliveryType: "hm_led" });
  assert.equal(completionRefusal({ ...base, course: hmLed }), null);
  assert.match(completionRefusal({ ...base, course: hmLed, staffUserId: "hm" }) ?? "", /your own attendance/);
  assert.match(
    completionRefusal({ ...base, course: hmLed, actorRoleKey: "nurse" }) ?? "",
    /Only a House Manager can record an HM-led course/,
  );
  assert.match(
    completionRefusal({ ...base, course: hmLed, actorCanRecordAttendance: false }) ?? "",
    /Only the person who led the session/,
  );
  // In person: any attendance-grant holder who led it (an RN here).
  assert.equal(completionRefusal({ ...base, course: course({ deliveryType: "in_person" }), actorRoleKey: "nurse" }), null);
  // Archived and draft courses take nothing.
  assert.match(completionRefusal({ ...base, course: course({ status: "archived" }) }) ?? "", /archived/);
  assert.match(completionRefusal({ ...base, course: course({ status: "draft" }) }) ?? "", /not published/);
});

test("completionHours: standing completions only; HM hours capped at the credit", () => {
  assert.deepEqual(
    completionHours([
      completion({ hoursCredited: 4 }),
      completion({ id: "x2", hoursCredited: 8, hoursWithHm: 8, deliveryType: "hm_led" }),
      completion({ id: "x3", hoursCredited: 6, voidedAt: `${TODAY}T11:00:00Z`, voidReason: "wrong" }),
      completion({ id: "x4", hoursCredited: 2, hoursWithHm: 5 }),
    ]),
    { hoursTotal: 14, hoursWithHm: 10 },
  );
  assert.deepEqual(completionHours(undefined), { hoursTotal: 0, hoursWithHm: 0 });
});

test("the gate counts course hours with line and session hours — and still gates everything else", () => {
  const inputs = {
    signoffs: [{ hoursTotal: 2, hoursWithHm: 0, na: false }],
    requiredTotal: 1,
    completeCount: 1,
    pendingCount: 0,
    overdueCount: 0,
    staffCountersigned: true,
    hmCountersigned: true,
    sessionHours: { hoursTotal: 2, hoursWithHm: 0 },
  };
  const short = evaluateInRatioGate({ ...inputs, courseHours: { hoursTotal: 12, hoursWithHm: 4 } });
  assert.equal(short.cleared, false);
  assert.equal(short.hoursTotal, 16);
  assert.equal(short.hoursWithHm, 4);
  const met = evaluateInRatioGate({ ...inputs, courseHours: { hoursTotal: 16, hoursWithHm: 8 } });
  assert.equal(met.cleared, true);
  assert.equal(met.hoursTotal, 20);
  // Hours met by courses never clear an unsigned checklist.
  const unsigned = evaluateInRatioGate({
    ...inputs,
    hmCountersigned: false,
    courseHours: { hoursTotal: 40, hoursWithHm: 40 },
  });
  assert.equal(unsigned.cleared, false);
  assert.deepEqual(unsigned.reasons, ["House manager countersignature missing"]);
});

test("courseRowsFor: assigned and overdue first, drafts hidden, archived only with history", () => {
  const courses = [
    course({ id: "a", title: "Alpha" }),
    course({ id: "b", title: "Bravo" }),
    course({ id: "c", title: "Charlie" }),
    course({ id: "d", title: "Delta", status: "draft" }),
    course({ id: "e", title: "Echo", status: "archived" }),
    course({ id: "f", title: "Foxtrot", status: "archived" }),
  ];
  const assignment = (courseId: string, dueOn: string | null): TrainingCourseAssignment => ({
    id: `as-${courseId}`,
    agencyId: "a1",
    courseId,
    userId: "u1",
    dueOn,
    assignedByUserId: "hm",
    assignedByName: "HM",
    assignedAt: `${TODAY}T00:00:00Z`,
  });
  const rows = courseRowsFor(
    {
      courses,
      assignments: [assignment("b", "2026-12-20"), assignment("c", "2026-12-01"), assignment("a", null)],
      completions: [
        completion({ courseId: "a" }),
        completion({ id: "x9", courseId: "e" }),
        completion({ id: "xv", courseId: "b", voidedAt: `${TODAY}T01:00:00Z`, voidReason: "oops" }),
      ],
      userId: "u1",
    },
    TODAY,
  );
  assert.deepEqual(
    rows.map((row) => [row.course.id, row.state]),
    [
      ["c", "overdue"],
      ["b", "assigned"],
      ["a", "completed"],
      ["e", "completed"],
    ],
  );
});

test("the MAR lock message names the hours missing and the path; a waiver or met hours drop that part", () => {
  const rules = { minHours: 20, minHmHours: 8 };
  const zero = medAdminClearanceMessage({
    hoursTotal: 0,
    hoursWithHm: 0,
    hourRules: rules,
    hoursShort: true,
    hoursWaiver: null,
    gateReasons: ["Training hours: 0.0 of 20 required", "Hours with the house manager: 0.0 of 8 required"],
  });
  assert.equal(
    zero,
    `${MED_ADMIN_CLEARANCE_MESSAGE}. You have 0.0 of 20 training hours (0.0 of 8 with the House Manager). ` +
      "Earn 20.0 more hours, 8.0 of them in courses led by the House Manager, in Training → Course catalog.",
  );
  const hmOnly = medAdminClearanceMessage({
    hoursTotal: 22,
    hoursWithHm: 6,
    hourRules: rules,
    hoursShort: true,
    hoursWaiver: null,
    gateReasons: ["Hours with the house manager: 6.0 of 8 required", "House manager countersignature missing"],
  });
  assert.match(hmOnly, /Earn 2\.0 more hours in courses led by the House Manager in Training → Course catalog\./);
  assert.match(hmOnly, /Also needed: House manager countersignature missing\.$/);
  const waived = medAdminClearanceMessage({
    hoursTotal: 0,
    hoursWithHm: 0,
    hourRules: rules,
    hoursShort: true,
    hoursWaiver: { id: "w" } as never,
    gateReasons: ["Staff signature missing on the training checklist"],
  });
  assert.equal(waived, `${MED_ADMIN_CLEARANCE_MESSAGE}. Also needed: Staff signature missing on the training checklist.`);
  assert.equal(medAdminClearanceMessage(null), `${MED_ADMIN_CLEARANCE_MESSAGE}.`);
});

test("formatCreditHours", () => {
  assert.equal(formatCreditHours(4), "4");
  assert.equal(formatCreditHours(3.5), "3.5");
  assert.equal(formatCreditHours(0.25), "0.25");
});
