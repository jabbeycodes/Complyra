import { test } from "node:test";
import assert from "node:assert/strict";
import { needsLogoStep } from "./logoStep";

const session = { roleKey: "administrator", platformAdmin: false, agencyStatus: "active" } as const;
const empty = { branding: { logoUrl: null }, sites: [] as unknown[] };

test("a new agency's administrator is asked for a logo", () => {
  assert.equal(needsLogoStep(session, empty), true);
});
test("nobody else is asked", () => {
  for (const roleKey of ["program_manager", "house_manager", "dsp", "nurse", "hr", "auditor"])
    assert.equal(needsLogoStep({ ...session, roleKey }, empty), false, roleKey);
  assert.equal(needsLogoStep({ ...session, platformAdmin: true }, empty), false);
  assert.equal(needsLogoStep({ ...session, agencyStatus: "pending" }, empty), false);
});
test("an agency with a logo, or already running homes, is not asked", () => {
  assert.equal(needsLogoStep(session, { ...empty, branding: { logoUrl: "data:image/png;base64,x" } }), false);
  assert.equal(needsLogoStep(session, { ...empty, sites: [{}] }), false);
});
