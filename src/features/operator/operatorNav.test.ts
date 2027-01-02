import test from "node:test";
import assert from "node:assert/strict";
import { defaultLandingPage, pageVisible } from "../../data/status";
import type { OperatorAgency, SessionUser } from "../../data/types";
import { parseRouteHash, routeHash } from "../../navigation/routes";
import { OPERATOR_NAV, OPERATOR_PAGES, agencyCounts, customersOnly, filterAgencies, operatorTab } from "./operatorNav";

const session = (patch: Partial<SessionUser> = {}): SessionUser => ({
  userId: "u", email: "", username: "platform.owner", fullName: "Op", jobTitle: "Platform owner",
  role: "administrator", roleKey: "administrator", agencyId: "p", agencyName: "Complyrer",
  agencyCode: "COMPLYRER-MO", siteId: null, mustChangePassword: false, expiresOn: null,
  permissions: { "roles.manage": true, "hr.view_staff": true, "audit.read": true, "individuals.view": true } as SessionUser["permissions"],
  platformAdmin: true, agencyStatus: "active", ...patch,
});
const agency = (id: string, status: OperatorAgency["status"], name = id, kind: OperatorAgency["kind"] = "customer"): OperatorAgency => ({
  id, name, agencyCode: `${id.toUpperCase()}-MO`, stateCode: "MO", provisionedBy: "self", status, kind, createdAt: null,
});

test("an operator lands on Platform and can open every operator page", () => {
  assert.equal(defaultLandingPage(session()), "Platform");
  for (const page of OPERATOR_PAGES) assert.equal(pageVisible(session(), page), true, page);
});

test("an operator is not offered care pages", () => {
  for (const page of ["Overview", "Individuals", "Scheduling", "Medication orders", "Weekly checklist", "Consents", "Sites & programs", "Site detail", "Individual chart", "Nursing delegations"])
    assert.equal(pageVisible(session(), page), false, page);
});

test("operator pages still honour the account's own permissions", () => {
  assert.equal(pageVisible(session({ role: "dsp", roleKey: "dsp", permissions: {} as SessionUser["permissions"] }), "Roles & access"), false);
});

test("an agency administrator keeps agency pages and gets no operator pages", () => {
  const admin = session({ platformAdmin: false });
  assert.equal(pageVisible(admin, "Agencies"), false);
  assert.equal(pageVisible(admin, "Platform"), false);
  assert.equal(pageVisible(admin, "Overview"), true);
  assert.equal(pageVisible(admin, "Settings"), true);
});

test("the Agencies page has a stable address", () => {
  assert.equal(routeHash({ page: "Agencies" }), "#/agencies");
  assert.equal(parseRouteHash("#/agencies")?.page, "Agencies");
});

test("the phone bar marks the current page, and More owns the rest", () => {
  assert.equal(operatorTab("Platform"), "Platform");
  assert.equal(operatorTab("Settings"), "Settings");
  assert.equal(operatorTab("Activity log"), "More");
  assert.deepEqual(OPERATOR_NAV.flatMap((g) => g.pages).sort(), [...OPERATOR_PAGES].filter((p) => p !== "Settings" && p !== "Help").sort());
});

test("counts and filters cover every agency status", () => {
  const rows = [agency("a", "active", "Evergreen"), agency("b", "pending", "Maplewood"), agency("c", "rejected", "Old Oak")];
  assert.deepEqual(agencyCounts(rows), { active: 1, pending: 1, rejected: 1, suspended: 0, total: 3 });
  assert.deepEqual(filterAgencies(rows, "", "pending").map((r) => r.id), ["b"]);
  assert.deepEqual(filterAgencies(rows, "ever", "all").map((r) => r.id), ["a"]);
  assert.deepEqual(filterAgencies(rows, "c-mo", "all").map((r) => r.id), ["c"]);
});

test("the date filter takes either end alone, and leaves out an agency with no date", () => {
  const on = (id: string, createdAt: string | null) => ({ ...agency(id, "active"), createdAt });
  const rows = [on("a", "2026-09-01T15:00:00Z"), on("b", "2026-10-01T15:00:00Z"), on("c", null)];
  const ids = (from: string, to: string) => filterAgencies(rows, "", "all", "all", { from, to }).map((r) => r.id);
  assert.deepEqual(ids("", ""), ["a", "b", "c"]);
  assert.deepEqual(ids("2026-09-15", ""), ["b"]);
  assert.deepEqual(ids("", "2026-09-15"), ["a"]);
  assert.deepEqual(ids("2026-09-01", "2026-10-01"), ["a", "b"]);
});

test("the demo and Complyrer's own agency are listed but not counted as customers", () => {
  const rows = [agency("a", "active"), agency("b", "active", "Demo", "demo"), agency("c", "active", "Complyrer", "internal"), agency("d", "pending")];
  assert.deepEqual(agencyCounts(customersOnly(rows)), { active: 1, pending: 1, rejected: 0, suspended: 0, total: 2 });
  assert.deepEqual(filterAgencies(rows, "", "all").length, 4);
  assert.deepEqual(filterAgencies(rows, "", "active", "customer").map((r) => r.id), ["a"]);
  assert.deepEqual(filterAgencies(rows, "", "all", "demo").map((r) => r.id), ["b"]);
});
