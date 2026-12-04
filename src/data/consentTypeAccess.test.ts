import { test } from "node:test";
import assert from "node:assert/strict";
import { canConfigureConsentTypes } from "./consents";
import type { SessionUser } from "./types";

const can = (roleKey: string, siteId: string | null = null) => canConfigureConsentTypes({ roleKey, siteId } as SessionUser);

test("the administrator and an agency-wide program manager set consent types", () => {
  assert.equal(can("administrator"), true);
  assert.equal(can("program_manager"), true);
  assert.equal(can("program_manager", "s1"), false);
  for (const r of ["house_manager", "nurse", "dsp", "hr", "auditor"]) assert.equal(can(r), false, r);
});
