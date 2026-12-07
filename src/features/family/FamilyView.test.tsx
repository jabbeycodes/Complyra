/**
 * PHASE 8 — the family view is read-only by construction: one button on the
 * whole page (Sign out), no form controls, no links that lead into the staff
 * app, and plain-language sections. Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import FamilyView from "./FamilyView";
import type { ViewerHome } from "../../data/familyAccess";

const home: ViewerHome = {
  viewer: { name: "A Guardian", relationshipKind: "legal_guardian" },
  agencyName: "Test Agency",
  profile: {
    fullName: "Test Person", preferredName: "Tess", dateOfBirth: "1980-01-01", home: "Maple House",
    language: "English", serviceCoordinator: "A Coordinator", planStart: "2026-01-01", planEnd: "2026-12-31",
    specializedDiet: "", allergies: [{ allergen: "Peanuts", reaction: "Hives" }],
  },
  programs: [{ name: "Cooking", planYear: "2026", effectiveOn: "2026-01-01", expiresOn: "2026-12-31", goals: ["Make breakfast"] }],
  appointments: [{ date: "2026-12-20", startTime: "09:30", endTime: "10:00", provider: "A Doctor", specialty: "Dental", reason: "Cleaning", place: "" }],
  medications: [
    { name: "Medone", strength: "10 mg", asNeeded: false, dose: "1 tablet", schedule: "Twice daily", times: ["08:00", "21:00"], purpose: "Blood pressure" },
    { name: "Medtwo", strength: "5 mg", asNeeded: true, dose: "1 tablet", schedule: "Every 6 hours as needed", times: [], purpose: "" },
  ],
};

function render(view: ViewerHome = home) {
  return renderToStaticMarkup(createElement(FamilyView, { home: view, onSignOut: () => {} }));
}

test("the family view shows the four agreed sections in plain words", () => {
  const html = render();
  for (const heading of ["About Tess", "Goals", "Upcoming appointments", "Medicines"]) {
    assert.ok(html.includes(heading), heading);
  }
  assert.ok(html.includes("Tess’s record"));
  assert.ok(html.includes("This page is for reading only"));
  assert.ok(html.includes("Make breakfast"));
  assert.ok(html.includes("9:30 AM"));
  assert.ok(html.includes("Twice daily · at 8:00 AM and 9:00 PM"), "dose times sit beside the frequency (F8-2)");
  assert.ok(html.includes("Only when needed"));
  assert.ok(html.includes("Peanuts"));
});

test("the family view has exactly one action — Sign out — and no write controls of any kind", () => {
  const html = render();
  const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /Sign out/);
  assert.match(buttons[0], /class="family-signout"/);
  for (const control of ["<input", "<textarea", "<select", "<form", "contenteditable", "disabled", "<a "]) {
    assert.equal(html.includes(control), false, `no ${control}`);
  }
  for (const word of ["Message", "Upload", "Edit", "Add ", "Save", "Delete", "Coming soon"]) {
    assert.equal(html.includes(word), false, `no "${word}"`);
  }
});

test("the person viewing their own record is spoken to directly", () => {
  const html = render({ ...home, viewer: { name: "Test Person", relationshipKind: "self" } });
  assert.ok(html.includes("Your record"));
  assert.ok(html.includes("About you"));
});

test("empty sections say so plainly instead of disappearing", () => {
  const html = render({ ...home, programs: [], appointments: [], medications: [], profile: { ...home.profile, allergies: [] } });
  for (const line of [
    "No allergies are on record.",
    "There are no approved goals to show right now.",
    "No upcoming appointments are scheduled.",
    "No medicines are on record.",
  ]) assert.ok(html.includes(line), line);
});

test("the sign-out target meets the 48px minimum", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./family.css", import.meta.url), "utf8");
  const rule = /\.family-signout\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(rule, /min-height:\s*var\(--tap-min\)/);
  const tokens = readFileSync(new URL("../../tokens.css", import.meta.url), "utf8");
  assert.match(tokens, /--tap-min:\s*48px/);
});
