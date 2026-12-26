import { test, expect, homePickerShown, type Locator, type Page } from "./fixtures";

/**
 * Print opens its own tab. When the browser refuses that tab, each screen
 * says nothing was printed and why, and stays usable. These screens used to
 * print from a hidden frame on the app's own tab instead, which could freeze
 * the app while it said "Opened for printing", or said nothing at all.
 */
const REFUSED = "Nothing was printed. Your browser blocked the print page.";

async function signIn(page: Page, view: "desktop" | "mobile", { refuse }: { refuse: boolean }) {
  await page.addInitScript(({ view, refuse }) => {
    localStorage.setItem("complyrer.viewMode", view);
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    if (refuse) window.open = () => null;
  }, { view, refuse });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Username")).toHaveCount(0);
}

async function openChart(page: Page) {
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const chart = page.locator(".individual-chart");
  await expect(chart.getByRole("heading", { name: "Trackers and logs" })).toBeVisible();
  return chart;
}

/** The refusal is said, nothing claims success, and no frame is left to print from. */
async function expectRefused(page: Page, where: Locator, shot: string) {
  await expect(where.getByText(REFUSED)).toBeVisible();
  await expect(page.getByText(/opened for printing/i)).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  await where.getByText(REFUSED).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/print-blocked-${shot}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test("chart: the profile and the trackers say when the print page is blocked", async ({ page }) => {
  await signIn(page, "desktop", { refuse: true });
  const chart = await openChart(page);

  await chart.getByRole("button", { name: "Print profile" }).click();
  await expectRefused(page, chart, "profile");
  // The chart's error line is at its top, so a button far down raises it as a notice too.
  await expect(page.getByRole("region", { name: "Notifications" }).getByText(REFUSED)).toBeVisible();

  const trackers = page.locator(".health-track-widget");
  await trackers.getByRole("button", { name: /^Print / }).click();
  await expectRefused(page, trackers, "trackers");
  // There is no Download button here, so the message must not name one.
  await expect(trackers.getByRole("alert")).not.toContainText("Download");
});

async function openConsents(page: Page) {
  await page.getByRole("button", { name: "Consents", exact: true }).click();
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator(".cw-name").first().click();
  return page.getByRole("dialog");
}

test("consents: the summary says when the print page is blocked", async ({ page }) => {
  await signIn(page, "desktop", { refuse: true });
  const panel = await openConsents(page);
  await panel.getByRole("button", { name: "Print consent summary" }).click();
  await expectRefused(page, panel, "consent-summary");
});

test("consents: a packet says when the print page is blocked, and still downloads", async ({ page }) => {
  await signIn(page, "desktop", { refuse: true });
  const panel = await openConsents(page);
  const packets = panel.getByRole("region", { name: "Consent packets", exact: true });
  await packets.getByText("Create a packet", { exact: true }).click();
  await packets.getByLabel("Expected signer", { exact: true }).fill("Jordan Lee");
  await packets.getByLabel("Expiry/review date", { exact: true }).fill("2027-09-12");
  await packets.getByRole("button", { name: "Create draft packet", exact: true }).click();
  await packets.getByRole("button", { name: "Generate packet", exact: true }).click();
  await packets.getByRole("button", { name: "Print packet", exact: true }).click();
  await expectRefused(page, packets, "consent-packet");
  // The way out the message offers works.
  const download = page.waitForEvent("download");
  await packets.getByRole("button", { name: "Download packet", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("Consent packet.pdf");
  await expect(packets.getByText(REFUSED)).toHaveCount(0);
});

test("site: the drill schedule says when the print page is blocked", async ({ page }) => {
  await signIn(page, "desktop", { refuse: true });
  await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.locator(".location-card").filter({ hasText: "Cedar House" }).getByRole("button", { name: /Open site/ }).click();
  await page.getByRole("tab", { name: "Checklists" }).click();
  const drills = page.locator(".site-drills");
  await drills.getByRole("button", { name: /^Print drill schedule/ }).click();
  await expectRefused(page, drills, "drills");
});

test("phone: a rights packet says when the print page is blocked", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "mobile", { refuse: true });
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).click();
  await page.getByRole("button", { name: "Health", exact: true }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await page.getByRole("button", { name: /Consents/ }).first().click();
  const print = page.getByRole("button", { name: "Print packet", exact: true }).first();
  await print.click();
  expect((await print.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await expectRefused(page, page.locator(".msh-row", { has: print }), "phone-rights-packet");
});

test("a printed record opens in its own tab, and the screen says so", async ({ page }) => {
  await signIn(page, "desktop", { refuse: false });
  await openChart(page);
  const trackers = page.locator(".health-track-widget");
  const popup = page.waitForEvent("popup");
  await trackers.getByRole("button", { name: /^Print / }).click();
  const tab = await popup;
  await expect(tab.getByRole("heading", { level: 1 })).toContainText("Ellis Hart");
  await expect(trackers.getByRole("status").filter({ hasText: "Opened for printing." })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});
