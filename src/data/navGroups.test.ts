import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NAV_GROUPS, menuPageFor, navGroupStartsOpen, readNavGroupOpen, writeNavGroupOpen } from "./navGroups";
import { CANONICAL_PAGE_ORDER } from "./status";

const pages = NAV_GROUPS.flatMap((group): string[] => [...group.pages]);

beforeEach(() => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
  });
});

test("the groups are Programs, Care, Compliance, Admin and the Employee hub, and each page is in one", () => {
  assert.deepEqual(NAV_GROUPS.map((g) => g.title), ["Programs", "Care", "Compliance", "Admin", "Employee hub"]);
  assert.equal(new Set(pages).size, pages.length);
  const holds = (title: string, page: string) =>
    (NAV_GROUPS.find((g) => g.title === title)!.pages as readonly string[]).includes(page);
  assert.ok(holds("Care", "Mileage") && holds("Care", "Controlled counts"));
  assert.ok(holds("Compliance", "QA Review") && holds("Compliance", "Report Library"));
  assert.ok(holds("Admin", "Staff") && !holds("Programs", "Staff"));
});

test("no page main has is left out of the menu", () => {
  // Platform and Agencies are the operator's; Settings sits under the menu.
  const elsewhere = ["Platform", "Agencies", "Settings"];
  assert.deepEqual(CANONICAL_PAGE_ORDER.filter((p) => !elsewhere.includes(p) && !pages.includes(p)), []);
});

test("Admin starts open for those who run it and closed for everyone else", () => {
  for (const roleKey of ["administrator", "compliance_admin", "hr"]) assert.equal(navGroupStartsOpen("Admin", { roleKey }), true);
  for (const roleKey of ["program_manager", "house_manager", "auditor", "dsp"]) assert.equal(navGroupStartsOpen("Admin", { roleKey }), false);
  assert.equal(navGroupStartsOpen("Care", { roleKey: "dsp" }), true);
});

test("a pick is remembered for the person who made it, not the next one to sign in", () => {
  writeNavGroupOpen("one", "Care", false);
  writeNavGroupOpen("one", "Admin", true);
  assert.equal(readNavGroupOpen("one", "Care", true), false);
  assert.equal(readNavGroupOpen("one", "Admin", false), true);
  assert.equal(readNavGroupOpen("two", "Care", true), true);
  assert.equal(readNavGroupOpen("two", "Admin", false), false);
});

test("a damaged saved value falls back to the start", () => {
  for (const bad of ["{", "null", '{"Care":"no"}']) {
    sessionStorage.setItem("complyrer.navGroups.one", bad);
    assert.equal(readNavGroupOpen("one", "Care", true), true);
  }
});

test("a page opened from a list belongs to that list's menu item", () => {
  assert.equal(menuPageFor("Site detail"), "Sites & programs");
  assert.equal(menuPageFor("Event report"), "Sites & programs");
  assert.equal(menuPageFor("Individual chart"), "Individuals");
  assert.equal(menuPageFor("Nursing delegations"), "Requirements", "a requirement category");
  assert.equal(menuPageFor("Mileage"), "Mileage");
  assert.equal(menuPageFor("Settings"), "Settings");
});
