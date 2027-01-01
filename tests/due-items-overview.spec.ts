import { test, expect, type Page } from "./fixtures";

// #75 + #76: the site Overview due-items list must show both typed row types
// with the craft copy, and the Individual chart must carry the HM alone-time
// editor and the scheduled-med MAR check-off. The demo seed is deterministic
// under the fixture's fixed clock (2026-09-12).

function shotPath(name: string) {
  return `${process.env.WALKTHROUGH_DIR || "/opt/cursor/artifacts/screenshots"}/${name}`;
}

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

test("Overview due items show missing Shift notes + unmarked meds with craft copy", async ({
  page,
}) => {
  await signIn(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Sites & programs", exact: true })
    .click();
  await page.locator(".location-card", { hasText: "Cedar" }).first().click();
  await expect(page.locator(".site-hero")).toBeVisible();
  await page
    .locator(".muted")
    .filter({ hasText: "Loading" })
    .waitFor({ state: "hidden", timeout: 8_000 })
    .catch(() => undefined);

  const panel = page.locator(".site-detail-panel");
  await expect(page.getByRole("heading", { name: "Due items", exact: true })).toBeVisible();
  // #75 — missing Shift note row.
  await expect(panel).toContainText("Missing Shift note");
  await expect(panel).toContainText("Morgan · Day · 6:00 a.m.–2:00 p.m.");
  await expect(panel).toContainText("Needed from Alex Morgan");
  // T558 (mobile remainders): Cedar runs on a schedule (its coverage board
  // below has the week's shifts), so the never-scheduled line must NOT show
  // here — the owed note follows the shift, not the assignment list.
  await expect(panel).not.toContainText("No one is on the schedule at this home yet");
  // #76 — unmarked medication row. This row only renders in this form
  // when the sample clock is read on the agency's Central clock: the
  // fixtures pin now carries an explicit -05:00 offset, because a
  // timezone-naive string is parsed in the host's local timezone and on
  // a UTC host the 8:00 a.m. dose is still inside its window (rendering
  // the in-window "Due now" row instead of the past-window one).
  await expect(panel).toContainText("Unmarked medication");
  await expect(panel).toContainText("Window ended 9:00 a.m. · still not marked");
  const rows = panel.locator(".due-item-row");
  await expect(rows.getByText("Weekly checklist", { exact: true }).first()).toBeVisible();
  await expect(panel.getByText("Loading due items…", { exact: true })).toHaveCount(0);
  const count = await rows.count();
  expect(count).toBeGreaterThan(2);
  await expect(
    page.locator(".site-hero-stat").filter({ hasText: "Due items" }).locator("strong"),
  ).toHaveText(String(count));
  await page.screenshot({ path: shotPath("cedar-overview-due-items.png") });
});

test("Individual chart carries the alone-time editor and MAR check-off", async ({
  page,
}) => {
  await signIn(page);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Sites & programs", exact: true })
    .click();
  await page.locator(".location-card", { hasText: "Cedar" }).first().click();
  await expect(page.locator(".site-hero")).toBeVisible();
  await page.getByLabel("Individuals in this house").getByText("Ellis").click();
  await expect(page.getByRole("heading", { name: "Ellis Hart" }).first()).toBeVisible();

  // #75 — HM alone-time editor with the seeded recurring window.
  await expect(page.locator(".alone-time-card")).toContainText("Alone time");
  await expect(page.locator(".alone-time-card")).toContainText(
    "6:00 a.m.–2:00 p.m.",
    { timeout: 8_000 },
  );
  await page.locator(".alone-time-card").screenshot({
    path: shotPath("ellis-chart-alone-time.png"),
  });

  // #76 — MAR check-off with the four clearing statuses; PRN excluded.
  const mar = page.locator(".mar-card");
  await expect(mar).toContainText("Medication administration");
  await expect(mar).toContainText("Levetiracetam", { timeout: 8_000 });
  await expect(mar.getByRole("button", { name: "Given" }).first()).toBeVisible();
  await expect(mar.getByRole("button", { name: "On hold" }).first()).toBeVisible();
  // T617: PRN meds are never scheduled dose rows; they live only in the
  // MAR Day's PRN section, with "Log PRN dose".
  const prnSection = mar.locator(".mar-prn");
  await expect(prnSection).toContainText("Lorazepam");
  await expect(prnSection.getByRole("button", { name: "Log PRN dose" })).toBeVisible();
  await expect(
    mar.locator(".mar-row:not(.mar-prn-row)", { hasText: "Lorazepam" }),
  ).toHaveCount(0);
  await mar.screenshot({ path: shotPath("ellis-chart-mar.png") });
});

test("Site Overview shows the latest in-progress QA review with its decided count", async ({ page }) => {
  await signIn(page);
  const sidebar = page.locator(".sidebar");
  await sidebar.getByRole("button", { name: "QA Review", exact: true }).click();
  const newReview = page.locator(".qa-new-audit");
  await newReview.getByRole("combobox").first().selectOption({ label: "Cedar House" });
  await newReview.getByLabel("Year").fill("2027");
  await page.getByRole("button", { name: "Start review", exact: true }).click();
  await page.getByRole("button", { name: /Home environment/ }).click();
  // #434: the QA answers read Available / Not available / Not applicable
  // (stored yes / no / na); exact keeps "Available" off "Not available".
  const yes = page.locator(".qa-item:not(.qa-item--locked)").first().getByRole("button", { name: "Available", exact: true });
  await yes.click();
  await expect(yes).toHaveAttribute("aria-pressed", "true");

  await sidebar.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.locator(".location-card", { hasText: "Cedar" }).first().click();
  const qaStat = page.locator(".site-hero-stat").filter({ hasText: "QA review" });
  await expect(qaStat.locator("strong")).toHaveText(/^In progress · [1-9]\d* of \d+ decided$/);
  await expect(qaStat).toContainText("2027");
});
