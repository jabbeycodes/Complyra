import { test, expect, homePickerShown, type Locator, type Page } from "./fixtures";

/**
 * T836: choosing Fall on an event report asks about injury, head strike,
 * vital signs and who was told. Submitting waits for the answers, a draft does
 * not, and the answers show on the report, after a reload, and in print.
 */
test.setTimeout(90_000);
test.use({ actionTimeout: 10_000 });

async function signIn(page: Page, width: number, desktop: boolean) {
  await page.setViewportSize({ width, height: 900 });
  if (desktop) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const pick = (box: Locator, question: string, answer: string) =>
  box.getByRole("group", { name: question }).getByRole("radio", { name: answer, exact: true }).check();

async function answerFall(box: Locator) {
  await pick(box, "Did anyone see the fall?", "No, they were found");
  await pick(box, "Were they hurt?", "Yes");
  await box.getByLabel("What is the injury?").fill("Bruise");
  await box.getByLabel("Where on the body?").fill("Left knee");
  await pick(box, "Did they hit their head?", "Not sure");
  await box.getByLabel("What was done to check for a head injury, and when?").fill("Looked for bumps, asked how she felt, 3:10 PM");
  await box.getByLabel("Who checked them, and who was told about their head?").fill("Sarah Mitchell checked, Cameron Price told");
  await pick(box, "Were vital signs checked?", "Yes");
  await box.getByLabel("What were the vital signs, and when?").fill("120/80, pulse 72, 3:15 PM");
  await pick(box, "Was a nurse or doctor told?", "Yes");
  await box.getByLabel("Who was told, and when?").fill("Cameron Price, 3:20 PM");
  await pick(box, "Was the guardian or family told?", "No");
  await box.getByLabel("Why not, or what was tried?").fill("Left two messages");
}

async function expectFits(page: Page, box: Locator) {
  const small = await box.evaluate((el) => [...el.querySelectorAll(".ger-ask-options label, textarea")].flatMap((row) => {
    const r = row.getBoundingClientRect();
    return r.height >= 47.5 && r.left >= 0 && r.right <= document.documentElement.clientWidth ? [] : [`${row.textContent} ${r.width}x${r.height}`];
  }));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const width of [320, 390, 1920]) {
  test(`report form at ${width}: Fall asks its questions, waits for answers, and shows them`, async ({ page }, info) => {
    // A headless browser has no PDF viewer, so the app would download the sheet.
    await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true }));
    await signIn(page, width, true);
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
    await page.goto("/#/event-reports/ger-showcase-harper-illness");
    await page.getByRole("button", { name: /^All event reports at/ }).click();
    await page.getByRole("button", { name: "New report" }).click();
    const form = page.locator(".ger-form");
    const asks = form.locator(".ger-asks");
    await expect(asks).toHaveCount(0);
    await form.getByLabel("Event type").selectOption("Fall");
    await expect(asks.getByRole("group", { name: "Did they hit their head?" })).toBeVisible();
    await expect(asks.locator("input:checked")).toHaveCount(0);
    await expect(form.getByLabel(/^Anyone else told/), "no second place to write who was told").toBeVisible();
    await form.getByLabel("What happened").fill("Slipped by the sink.");
    await form.getByLabel("Reporting staff name").fill("Sarah Mitchell");
    await form.getByLabel(/Electronic signature/).fill("Sarah Mitchell");
    await form.getByRole("button", { name: "Save and submit" }).click();
    await expect(form.getByRole("alert")).toContainText("6 questions still need an answer");
    await expect(asks.getByRole("group", { name: "Did anyone see the fall?" }).getByRole("radio", { name: "Yes, it was witnessed" })).toBeFocused();
    await asks.screenshot({ path: info.outputPath("form-missing.png") });
    await answerFall(asks);
    await expect(form.getByRole("alert")).toHaveCount(0);
    await expectFits(page, asks);
    await asks.screenshot({ path: info.outputPath("form-answered.png") });
    await form.getByRole("button", { name: "Save and submit" }).click();

    const report = page.locator(".ger-detail");
    const reads = async () => {
      await expect(report).toContainText("No, they were found");
      await expect(report).toContainText("Looked for bumps, asked how she felt, 3:10 PM");
      await expect(report).toContainText("Left knee");
      await expect(report).toContainText("Nurse or doctor — Cameron Price, 3:20 PM");
      await expect(report).toContainText("Guardian or family — not told (Left two messages)");
    };
    await reads();
    await report.screenshot({ path: info.outputPath("report.png") });
    await page.reload();
    await page.goto("/#/event-reports/ger-showcase-harper-illness");
    await page.getByRole("button", { name: /^All event reports at/ }).click();
    await page.locator(".record-row-main").filter({ hasText: "Fall — " }).first().click();
    await reads();

    if (width !== 1920) return;
    const tab = page.waitForEvent("popup");
    await report.getByRole("button", { name: "Print event report" }).click();
    const sheet = (await tab).locator("body");
    await expect(sheet).toContainText("Did they hit their head?");
    await expect(sheet).toContainText("Not sure");
    await expect(sheet).toContainText("No, they were found");
    await expect(sheet).toContainText("Sarah Mitchell checked, Cameron Price told");
    await expect(sheet).toContainText("Guardian or family — not told (Left two messages)");
    await (await tab).screenshot({ path: info.outputPath("print.png"), fullPage: true });
  });
}

for (const width of [320, 390]) {
  test(`phone form at ${width}: Fall asks the same questions, and a draft may leave them blank`, async ({ page }, info) => {
    await signIn(page, width, false);
    await expect(page.locator(".msh-main")).toBeVisible({ timeout: 20_000 });
    if (await homePickerShown(page)) await page.locator(".msh-main").getByRole("button", { name: /Willow House/ }).first().click();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /^More/ }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Event Reports/ }).click();
    await page.getByRole("button", { name: "File an incident report" }).click();
    const asks = page.locator(".ger-asks");
    await expect(asks).toHaveCount(0);
    await page.getByLabel("Event type").click();
    await page.getByRole("option", { name: "Fall" }).click();
    await expect(asks.getByRole("group", { name: "Were they hurt?" })).toBeVisible();
    await page.getByLabel("What happened").fill("Slipped by the sink.");
    await page.getByLabel(/Electronic signature/).fill("Sarah Mitchell");
    await page.getByRole("button", { name: "File report" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("6 questions still need an answer");
    await expectFits(page, asks);
    await page.screenshot({ path: info.outputPath("phone-missing.png"), fullPage: true });
    if (width === 320) {
      await pick(asks, "Were they hurt?", "No");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.locator(".msh-ger-detail")).toContainText("Not answered");
      return;
    }
    await answerFall(asks);
    await asks.screenshot({ path: info.outputPath("phone-answered.png") });
    await page.getByRole("button", { name: "File report" }).click();
    const report = page.locator(".msh-ger-detail");
    await expect(report).toContainText("No, they were found");
    await expect(report).toContainText("Sarah Mitchell checked, Cameron Price told");
    await expect(report).toContainText("Left knee");
    await expect(report).toContainText("Guardian or family — not told (Left two messages)");
    await report.screenshot({ path: info.outputPath("phone-report.png") });
  });
}
