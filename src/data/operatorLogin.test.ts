import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_PASSWORD } from "./types";
import { createEvergreenSeed, PLATFORM_USER_ID } from "./seed";
import { getsDemoPassword, operatorPasswordProblem } from "./operatorLogin";

test("the operator password must be set", () => {
  assert.match(operatorPasswordProblem(undefined) ?? "", /PLATFORM_OWNER_PASSWORD/);
  assert.match(operatorPasswordProblem("") ?? "", /PLATFORM_OWNER_PASSWORD/);
});

test("the operator password can't be the public demo password, or contain it", () => {
  assert.match(operatorPasswordProblem(DEMO_PASSWORD) ?? "", /16|demo/);
  assert.match(operatorPasswordProblem(`${DEMO_PASSWORD}-but-longer`) ?? "", /demo/);
  assert.match(operatorPasswordProblem(`X${DEMO_PASSWORD.toUpperCase()}X1234`) ?? "", /demo/);
});

test("the operator password needs 16 characters and no stray spaces", () => {
  assert.match(operatorPasswordProblem("short-pass-123") ?? "", /16/);
  assert.match(operatorPasswordProblem(" plenty-long-enough-pass ") ?? "", /space/);
  assert.equal(operatorPasswordProblem("correct-horse-battery-staple-9"), null);
});

test("hosted seeding gives the demo password to demo staff only, never the operator", () => {
  const seed = createEvergreenSeed();
  const operator = seed.profiles.find((p) => p.id === PLATFORM_USER_ID);
  assert.ok(operator, "the seed still includes the operator profile");
  assert.equal(getsDemoPassword(operator), false);
  for (const profile of seed.profiles.filter((p) => p.platformAdmin)) {
    assert.equal(getsDemoPassword(profile), false, `${profile.username} has platform access`);
  }
  assert.ok(seed.profiles.some((p) => getsDemoPassword(p)), "demo staff still get the demo password");
});
