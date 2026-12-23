import { test, expect, type Page } from "./fixtures";

async function signIn(
  page: Page,
  username = "sarah.mitchell",
  password = "Evergreen!demo1",
) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({
    timeout: 10_000,
  });
}

async function openEllis(page: Page) {
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const chart = page.locator(".individual-chart");
  // The chart title is the h1; the Consents register section below it
  // repeats the person's name as its own h3, so pin the title by level.
  await expect(chart.getByRole("heading", { name: "Ellis Hart", exact: true, level: 1 })).toBeVisible();
  return chart;
}

test("Ellis opens as a full chart with widgets, download, and med count", async ({
  page,
}, testInfo) => {
  const shot = (name: string) =>
    `${process.env.WALKTHROUGH_DIR || testInfo.outputDir}/${name}`;
  await signIn(page);
  const chart = await openEllis(page);
  // Exact match: the chart also has a "Care plan document" heading,
  // which the substring "Care plan" matches as well.
  await expect(chart.getByRole("heading", { name: "Nursing care plans", exact: true })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "Delegations" })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "Upcoming clinical renewals" })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "Medication board" })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "Assigned staff" })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "In-home training checklist" }).first()).toBeVisible();
  await expect(chart).toContainText("Alex Morgan");
  await expect(chart).toContainText("days left");
  await page.screenshot({ path: shot("individual_chart.png"), fullPage: true });

  const download = page.waitForEvent("download");
  await chart
    .locator(".chart-widget")
    .filter({ hasText: "Care plan" })
    .getByRole("button", { name: "Download" })
    .click();
  expect((await download).suggestedFilename()).toMatch(/complyrer-care-plan-ellis-hart/);

  const keppra = chart.locator(".med-card").filter({ has: page.getByLabel("Pills remaining") }).filter({ hasText: "Levetiracetam" });
  await keppra.getByLabel("Pills remaining").fill("40");
  await keppra.getByLabel("Pills per day").fill("2");
  // 40 differs from the expected 28 on hand, so the delivery count carries
  // a variance reason (PR #207 — the API refuses an unexplained one).
  await keppra.getByLabel(/Count variance/).fill("Pharmacy delivery of 12 arrived");
  await keppra.getByRole("button", { name: "Record delivery count" }).click();
  // PR #258: the headline is the labeled on-hand count, and the manual
  // count sits beneath it with its own label — never a bare number.
  await expect(keppra).toContainText("On hand: 40 pills");
  await expect(keppra).toContainText("Recorded count: 40 pills");

  const trainingDownload = page.waitForEvent("download");
  await chart
    .locator(".obligation-card")
    .filter({ hasText: "Alex Morgan" })
    .getByRole("button", { name: "Download" })
    .click();
  expect((await trainingDownload).suggestedFilename()).toMatch(
    /complyrer-training-alex-morgan-ellis-hart/,
  );
});

test("DSP sees meds and their training row, not annuals", async ({ page }) => {
  await signIn(page, "alex.morgan");
  const chart = await openEllis(page);
  await expect(chart.getByRole("heading", { name: "Medication board" })).toBeVisible();
  await expect(chart.getByRole("heading", { name: "Upcoming clinical renewals" })).toHaveCount(0);
  await expect(chart.getByRole("heading", { name: "Delegations" })).toHaveCount(0);
  await expect(chart).toContainText("Alex Morgan");
  await expect(chart.getByRole("heading", { name: "In-home training checklist" }).first()).toBeVisible();
  const training = chart.locator(".training-card").first();
  await expect(training).toContainText("Check off every training item before you sign.");
  // The box shows the saved record, so it ticks once the save lands.
  // check() demands it in the same instant and lost that race on slow runners.
  const firstItem = training.getByRole("checkbox").first();
  await firstItem.click();
  await expect(firstItem).toBeChecked();
  await expect(training).toContainText("1/");
  await expect(training).toContainText("Check off every training item before you sign.");
});
