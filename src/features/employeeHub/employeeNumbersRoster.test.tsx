/**
 * The payroll roster keeps deactivated people for their final pay, so it is
 * longer than the staff count on the Overview. It says so.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/employeeHub/employeeNumbersRoster.test.tsx
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmployeeNumberRoster, hubStaffLabel, rosterCountText } from "./staffRoster";

const person = (userId: string, deactivated = false) => ({
  userId, fullName: `Person ${userId}`, email: "", roleKey: "dsp", siteId: null, deactivated,
});

test("the count names current and deactivated staff apart", () => {
  assert.equal(rosterCountText([person("1"), person("2"), person("3", true)]), "2 current staff · 1 deactivated, kept for final pay");
  assert.equal(rosterCountText([person("1")]), "1 current staff");
});

test("each deactivated person is marked on the payroll roster", () => {
  assert.equal(hubStaffLabel(person("3", true)), "Person 3 (deactivated)");
  const html = renderToStaticMarkup(
    <EmployeeNumberRoster staff={[person("1"), person("3", true)]} numberOf={() => 100} busy={false} onChange={() => {}} />,
  );
  assert.match(html, /1 current staff · 1 deactivated, kept for final pay/);
  assert.match(html, />Person 1</);
  assert.match(html, />Person 3 \(deactivated\)</);
});
