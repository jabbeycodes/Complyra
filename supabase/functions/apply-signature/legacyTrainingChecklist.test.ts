import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkLegacyChecklistSigning,
  trainingSignaturePatch,
  type LegacyTrainingChecklist,
} from "./legacyTrainingChecklist.ts";

const OWNER = "user-owner";
const MANAGER = "user-manager";
const STAFF_TIME = "2026-12-04T18:00:00.000Z";
const HM_TIME = "2026-12-04T18:05:00.000Z";
const STAFF_MARK = "signatures/staff.png";
const HM_MARK = "signatures/manager.png";

const checklist: LegacyTrainingChecklist = {
  id: "38f9e154-4454-49bd-9301-820b4f5ec066",
  staff_user_id: OWNER,
  items: [{ initialedAt: STAFF_TIME }, { initialedAt: STAFF_TIME }],
  staff_signed_at: null,
  staff_signature_mark: null,
  hm_signed_at: null,
  hm_signature_mark: null,
  updated_at: STAFF_TIME,
};

const staffSigned = {
  ...checklist,
  staff_signed_at: STAFF_TIME,
  staff_signature_mark: STAFF_MARK,
};

test("legacy checklist staff signing rejects a different user", () => {
  assert.deepEqual(checkLegacyChecklistSigning(checklist, true, MANAGER, true, HM_MARK), {
    message: "Staff must sign their own training sheet.",
    status: 403,
    code: "not_line_owner",
  });
});

test("legacy checklist staff signing requires a nonempty list with every item initialed", () => {
  for (const items of [[], [{ initialedAt: STAFF_TIME }, {}], [null]]) {
    assert.deepEqual(checkLegacyChecklistSigning({ ...checklist, items }, true, OWNER, false, STAFF_MARK), {
      message: "Check off every training item before you sign.",
      status: 409,
      code: "lines_open",
    });
  }
});

test("legacy checklist countersigning requires the house manager role", () => {
  assert.deepEqual(checkLegacyChecklistSigning(staffSigned, false, MANAGER, false, HM_MARK), {
    message: "Only a house manager can counter-sign training.",
    status: 403,
    code: "not_hm",
  });
});

test("a house manager cannot countersign their own legacy checklist", () => {
  assert.deepEqual(checkLegacyChecklistSigning(staffSigned, false, OWNER, true, HM_MARK), {
    message: "You can't countersign your own checklist.",
    status: 403,
    code: "self_countersign",
  });
});

test("a house manager must wait for staff to sign the legacy checklist", () => {
  assert.deepEqual(checkLegacyChecklistSigning(checklist, false, MANAGER, true, HM_MARK), {
    message: "Staff must sign this sheet before the house manager.",
    status: 409,
    code: "staff_first",
  });
});

test("legacy checklist staff and house manager signatures map to their respective update columns", () => {
  assert.equal(checkLegacyChecklistSigning(checklist, true, OWNER, false, STAFF_MARK), null);
  const staffPatch = trainingSignaturePatch("staff_sign", "Sam Staff", STAFF_MARK, STAFF_TIME);
  assert.deepEqual(staffPatch, {
    staff_signature_name: "Sam Staff",
    staff_signature_mark: STAFF_MARK,
    staff_signed_at: STAFF_TIME,
  });

  assert.equal(checkLegacyChecklistSigning({ ...checklist, ...staffPatch }, false, MANAGER, true, HM_MARK), null);
  assert.deepEqual(trainingSignaturePatch("hm_countersign", "Hal Manager", HM_MARK, HM_TIME), {
    hm_signature_name: "Hal Manager",
    hm_signature_mark: HM_MARK,
    hm_signed_at: HM_TIME,
  });
});

test("already-signed legacy checklists allow retries only with the existing mark", () => {
  assert.equal(checkLegacyChecklistSigning(staffSigned, true, OWNER, false, STAFF_MARK), null);
  assert.deepEqual(checkLegacyChecklistSigning(staffSigned, true, OWNER, false, "replacement.png"), {
    message: "This sheet is already signed by staff.",
    status: 409,
    code: "already_signed",
  });
});
