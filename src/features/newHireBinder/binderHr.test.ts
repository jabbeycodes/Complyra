/** Who acts as HR on a binder: asks, cancels, verifies and returns copies. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { actsAsBinderHr } from "./binderHr";
import { ROLE_TEMPLATES } from "../../data/permissions";
import type { SessionUser } from "../../data/types";

const seat = (roleKey: string, over: Record<string, boolean> = {}) => {
  const template = ROLE_TEMPLATES.find((role) => role.key === roleKey);
  assert.ok(template, `no role template named ${roleKey}`);
  return { roleKey, permissions: { ...template.permissions, ...over } } as unknown as SessionUser;
};

describe("actsAsBinderHr", () => {
  it("HR and administrators do, with their default access", () => {
    assert.equal(seat("administrator").permissions["certificates.manage"], false);
    assert.equal(actsAsBinderHr(seat("administrator")), true);
    assert.equal(actsAsBinderHr(seat("hr")), true);
  });
  it("a role granted certificates.manage does", () => {
    assert.equal(actsAsBinderHr(seat("house_manager", { "certificates.manage": true })), true);
  });
  it("house managers, staff, nurses and program managers do not", () => {
    for (const role of ["house_manager", "dsp", "nurse", "program_manager"]) {
      assert.equal(actsAsBinderHr(seat(role)), false, role);
    }
  });
  it("an auditor never does: that view is read-only", () => {
    assert.equal(actsAsBinderHr(seat("auditor", { "certificates.manage": true })), false);
  });
});
