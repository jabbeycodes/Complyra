import { moveVisitToToday, test, expect, type Page } from "./fixtures";

/**
 * X6: a follow-up written on the signed consultation form reaches the
 * Individual's chart (Health · Overview) and Audit Me's deadline list, and
 * opening it there shows its record. It stays open until staff book it from
 * the card. Demo sign-ins only.
 */
test.setTimeout(120_000);
const MORGAN = "Morgan Pruitt";
const CONSULTANT = "Dr. Helen Cho";
const DETAILS = "Repeat the fasting lipid panel first, then bring the mood log and the lab slip to the same clinic.";

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 2_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

for (const { width, followUpOn, words, pill } of [
  { width: 320, followUpOn: "2026-09-11", words: /September 11, 2026 \(overdue\)/, pill: "Overdue" },
  { width: 360, followUpOn: "2026-10-05", words: /October 5, 2026 ·/, pill: "Follow-ups" },
  { width: 390, followUpOn: "2026-09-11", words: /September 11, 2026 \(overdue\)/, pill: "Overdue" },
]) {
  test(`${width}px: a signed follow-up shows on the chart and opens from Audit Me`, async ({ page }) => {
    const shot = (name: string) => `${process.env.WALKTHROUGH_DIR}/x6-${width}-${name}.png`;
    await signIn(page);
    await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(MORGAN) }).first().click();
    await page.setViewportSize({ width, height: 844 });
    const health = page.locator(".health-widget");
    const card = health.locator(".follow-up-card");
    await expect(card).toContainText("No follow-ups waiting to be booked.");

    // Fill and sign the packet for the visit, with a follow-up.
    await health.getByRole("tab", { name: "Appointments" }).click();
    await moveVisitToToday(health);
    await health
      .locator(".appointment-card")
      .filter({ has: page.getByRole("button", { name: "Fill in packet" }) })
      .first()
      .getByRole("button", { name: "Fill in packet" })
      .click();
    await health.getByLabel(/Findings/).fill("Mood stable. Continue current dose.");
    await health.getByRole("radio", { name: "Yes" }).click();
    await health.getByLabel("Follow-up date").fill(followUpOn);
    await health.getByLabel("Follow-up details").fill(DETAILS);
    // Both answers and every field sit inside the card, tall enough to tap.
    const spill = await health.locator(".consult-followup").evaluate((form) => {
      const edge = form.getBoundingClientRect().right;
      return [...form.querySelectorAll("[role=radio], input:not([type=radio])")]
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.width > 1 && (box.right > edge || box.height < 48)).length;
    });
    expect(spill).toBe(0);
    await health.locator(".consult-followup").screenshot({ path: shot("form") });
    await noSidewaysScroll(page);
    await health.getByLabel("Provider name").fill(CONSULTANT);
    await health.locator(".consult-signoff").getByLabel("Date").fill("2026-09-12");
    const pad = health.locator(".consult-pad canvas");
    await pad.scrollIntoViewIfNeeded();
    const box = (await pad.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 80, { steps: 6 });
    await page.mouse.up();
    await health.getByRole("button", { name: "Sign and save to chart" }).click();
    await expect(health.getByText(/the appointment is completed|Signed and saved/)).toBeVisible({ timeout: 60_000 });

    // The chart, without a reload.
    await health.getByRole("tab", { name: "Overview" }).click();
    await expect(card).toContainText(CONSULTANT);
    await expect(card).toContainText(words);
    await expect(card).toContainText(DETAILS);
    await expect(card.locator(".kind-pill")).toHaveText(pill);
    await noSidewaysScroll(page);
    await expect(health.getByRole("tabpanel")).toHaveCount(1);
    const book = await card.getByRole("button", { name: `Book follow-up with ${CONSULTANT}` }).boundingBox();
    expect(book!.height).toBeGreaterThanOrEqual(48);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot("chart") });

    // Audit Me's deadline list, and the record behind it.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".sidebar").getByRole("button", { name: "Audit Me", exact: true }).click();
    await page.setViewportSize({ width, height: 844 });
    const showAll = page.getByRole("button", { name: /^Show all \d+ deadlines$/ });
    await expect(page.locator(".cc-item").first()).toBeVisible({ timeout: 30_000 });
    if (await showAll.isVisible()) await showAll.click();
    const row = page.locator("li.cc-item").filter({ hasText: "Appointment follow-up" }).filter({ hasText: MORGAN }).last();
    await expect(row).toContainText(`${MORGAN} — follow-up with ${CONSULTANT}`);
    await row.scrollIntoViewIfNeeded();
    await noSidewaysScroll(page);
    await page.screenshot({ path: shot("audit-me") });
    await row.getByRole("button").click();
    const source = page.getByRole("dialog", { name: "Source records", exact: true });
    await expect(source).toContainText(`Appointment follow-up — ${MORGAN}`);
    await expect(source).toContainText(DETAILS);
    await noSidewaysScroll(page);
    await page.screenshot({ path: shot("source") });
    await page.keyboard.press("Escape");

    // Only booking it closes it: Book follow-up opens New appointment with
    // the consultant and the follow-up date, linked to the form.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
    await page.getByRole("button", { name: new RegExp(MORGAN) }).first().click();
    await page.setViewportSize({ width, height: 844 });
    await expect(card).toContainText(DETAILS);
    await card.getByRole("button", { name: `Book follow-up with ${CONSULTANT}` }).click();
    const booking = health.locator("form.appointment-form");
    await expect(booking).toContainText("Book follow-up");
    await expect(booking).toContainText(`Follow-up for the ${CONSULTANT} visit`);
    await expect(booking.getByLabel("Date")).toHaveValue(followUpOn);
    await expect(booking.getByLabel("Consultant")).toHaveValue(CONSULTANT);
    await noSidewaysScroll(page);
    const unlink = await booking.getByRole("button", { name: "Not a follow-up" }).boundingBox();
    expect(unlink!.height).toBeGreaterThanOrEqual(48);
    await booking.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot("booking") });
    // New appointment over an open booking is a blank visit, not that booking.
    await health.getByRole("button", { name: "New appointment", exact: true }).click();
    await expect(booking.getByLabel("Consultant")).toHaveValue("");
    await expect(booking).not.toContainText("Follow-up for the");
    await health.getByRole("tab", { name: "Overview" }).click();
    await card.getByRole("button", { name: `Book follow-up with ${CONSULTANT}` }).click();
    await expect(booking.getByLabel("Consultant")).toHaveValue(CONSULTANT);
    await booking.getByRole("button", { name: "Save appointment" }).click();
    const anyway = page.getByRole("button", { name: "Save anyway" });
    if (await anyway.isVisible({ timeout: 1_000 }).catch(() => false)) await anyway.click();
    await expect(booking).toHaveCount(0, { timeout: 30_000 });
    await expect(
      health.locator(".appointment-card").filter({ hasText: `Follow-up for the ${CONSULTANT} visit` }),
    ).toHaveCount(1);
    await health.getByRole("tab", { name: "Overview" }).click();
    await expect(card).toContainText("No follow-ups waiting to be booked.");
  });
}
