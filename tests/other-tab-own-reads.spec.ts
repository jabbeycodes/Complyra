import { test, expect, type Page } from "./fixtures";

// Two tabs of one signed-in person on the same chart. Records the chart's
// sections read for themselves (not through the shared workspace) show in the
// other tab without a reload, and what is being typed there stays.
test.setTimeout(120_000);
const CHART = "/#/plans/00000000-0000-4000-8000-000000000101";

const trackers = (page: Page) => page.locator(".health-track-widget");
const behavior = (page: Page) => page.locator(".behavior-widget");

async function savePlan(page: Page, crisisSteps: string) {
  const edit = behavior(page).getByRole("button", { name: "Edit plan" });
  const steps = behavior(page).getByLabel("Crisis steps");
  await expect(edit.or(steps)).toBeVisible();
  if (await edit.isVisible()) await edit.click();
  await behavior(page).getByLabel("Target behaviors (one per line)").fill("Leaving the area");
  await behavior(page).getByLabel("Interventions that help").fill("Offer a break.");
  await steps.fill(crisisSteps);
  await behavior(page).getByRole("button", { name: "Save plan" }).click();
  await expect(edit).toBeVisible();
}

test("a health record and a behavior plan saved in one tab show in the other, and its typing stays", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator(".sidebar").waitFor();
  await page.goto(CHART);
  await expect(trackers(page)).toBeVisible();

  const other = await page.context().newPage();
  await other.clock.setFixedTime(new Date("2026-09-12T12:00:00-05:00"));
  await other.goto(CHART);
  await expect(trackers(other)).toBeVisible();
  // A reload would lose this, so it proves the tab was never reloaded.
  await other.evaluate(() => { (window as unknown as { kept: boolean }).kept = true; });
  const typing = trackers(other).getByLabel("Note", { exact: true });
  await typing.fill("Typing a note");

  await savePlan(page, "Call the house manager at once.");
  await expect(behavior(other)).toContainText("Call the house manager at once.");

  await trackers(page).getByLabel(/^Vaccine/).first().fill("Influenza");
  await trackers(page).getByLabel("Note", { exact: true }).fill("Left arm, no reaction");
  await trackers(page).getByRole("button", { name: "Add record" }).click();
  await expect(trackers(other)).toContainText("Left arm, no reaction");

  await expect(typing).toHaveValue("Typing a note");

  // Leaving still asks about that note, once, and a save elsewhere meanwhile does not answer it.
  const ask = other.getByRole("alertdialog", { name: "Discard this entry?" });
  const requirements = other.locator(".sidebar").getByRole("button", { name: "Requirements", exact: true });
  await requirements.click();
  await expect(ask).toBeVisible();
  await trackers(page).getByLabel(/^Vaccine/).first().fill("Hepatitis B");
  await trackers(page).getByLabel("Note", { exact: true }).fill("Second record, no reaction");
  await trackers(page).getByRole("button", { name: "Add record" }).click();
  await expect(trackers(other)).toContainText("Second record, no reaction");
  await expect(ask).toHaveCount(1);
  await ask.getByRole("button", { name: "Keep editing" }).click();
  // The dialog swallows presses while it fades out, so the next step waits for it to go.
  await expect(other.locator(".modal-backdrop")).toHaveCount(0);
  await expect(typing).toHaveValue("Typing a note");
  await expect(other).toHaveURL(/#\/plans\//);
  expect(await other.evaluate(() => (window as unknown as { kept?: boolean }).kept === true)).toBe(true);

  await requirements.click();
  await ask.getByRole("button", { name: "Discard entry" }).click();
  await expect(other).toHaveURL(/#\/requirements$/);
  await expect(ask).toHaveCount(0);
});
