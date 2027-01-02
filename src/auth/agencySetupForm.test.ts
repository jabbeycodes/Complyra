import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCreateAgency } from "../../supabase/functions/create-agency/handler.ts";
import { agencySetupProblems, reviewContactHref, suggestUsername, type AgencySetupValues } from "./agencySetupForm";

const GOOD: AgencySetupValues = {
  name: "Maplewood Homes",
  stateCode: "MO",
  slug: "maplewood",
  adminFullName: "Test Admin",
  adminUsername: "test.admin",
  adminTempPassword: "TempPass!1",
  email: "",
};

test("T648: an empty form names every required field, and only those", () => {
  const problems = agencySetupProblems({
    name: "", stateCode: "", slug: "", adminFullName: "", adminUsername: "", adminTempPassword: "", email: "",
  });
  assert.deepEqual(Object.keys(problems).sort(), [
    "adminFullName", "adminTempPassword", "adminUsername", "name", "slug", "stateCode",
  ]);
  assert.deepEqual(agencySetupProblems(GOOD), {});
});

test("T647: the form refuses what create-agency would refuse, before it is sent", async () => {
  const bad: [keyof AgencySetupValues, string][] = [
    ["name", "  "], ["stateCode", ""], ["stateCode", "ZZ"], ["slug", "a"], ["slug", "a".repeat(21)],
    ["adminFullName", " "], ["adminUsername", "ab"], ["adminUsername", "pat smith"], ["adminTempPassword", "short"],
  ];
  for (const [field, value] of bad) {
    const values = { ...GOOD, [field]: value };
    assert.ok(agencySetupProblems(values)[field], `${field}=${value} is caught on the form`);
    const answer = await handleCreateAgency(
      new Request("https://example.invalid", { method: "POST", body: JSON.stringify(values) }),
      { env: () => "x", createClient: () => ({}) },
    );
    assert.equal(answer.status, 400, `${field}=${value} is refused by the server too`);
  }
});

test("an optional email is checked only when given", () => {
  assert.equal(agencySetupProblems({ ...GOOD, email: "office@example.invalid" }).email, undefined);
  assert.ok(agencySetupProblems({ ...GOOD, email: "office" }).email);
});

test("the suggested username is always one the form accepts", () => {
  assert.equal(suggestUsername("Test O’Admin"), "test.o.admin");
  const long = suggestUsername("Anna ".repeat(20));
  assert.equal(agencySetupProblems({ ...GOOD, adminUsername: long }).adminUsername, undefined);
});

test("T646: the review email names the provider code", () => {
  assert.equal(reviewContactHref("MAPLEWOOD-MO"), "mailto:hello@complyrer.com?subject=Agency%20review%3A%20MAPLEWOOD-MO");
});
