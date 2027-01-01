import { test, expect, type Page } from "./fixtures";

/**
 * T687 / T688 (scheduling D72 simulation, 2026-12-22): a second appointment
 * at the same time is said before it is saved and needs a yes, and the
 * home's staff are told at once. Demo sign-ins only.
 */
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t687-${name}.png`, fullPage: true });

async function signIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 15_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function openForm(page: Page) {
  await page.goto("/#/appointments");
  await page.getByRole("button", { name: "Add appointment" }).click();
  return page.locator("form.appointment-form");
}

async function fill(form: ReturnType<Page["locator"]>, start: string, end: string, consultant: string) {
  await form.getByLabel("Individual").selectOption({ label: PERSON });
  await form.getByLabel("Date").fill("2026-09-18");
  await form.getByLabel("Start").fill(start);
  await form.getByLabel("End").fill(end);
  await form.getByLabel("Consultant").fill(consultant);
}

const PERSON = "Ellis Hart";

// Two sign-ins and four saves: more than one default 30 s budget on CI.
test.slow();

async function scheduleTwoAtOnce(page: Page, name: string) {
  let form = await openForm(page);
  await fill(form, "14:00", "15:00", "Dr. First");
  await expect(form.getByText("Two appointments at the same time")).toHaveCount(0);
  await form.getByRole("button", { name: "Save appointment" }).click();
  await expect(page.getByText(/Saved: Dr\. First/)).toBeVisible();

  form = await openForm(page);
  await fill(form, "14:30", "15:30", "Dr. Second");
  const clash = `${PERSON} already sees Dr. First on Fri, Sep 18, 2026, 2:00 PM to 3:00 PM.`;
  await expect(form.getByText(clash)).toBeVisible();
  await shot(page, `form-${name}`);
  await form.getByRole("button", { name: "Save appointment" }).click();

  const ask = page.getByRole("alertdialog", { name: "Two appointments at the same time" });
  await expect(ask.getByText(clash)).toBeVisible();
  await shot(page, `ask-${name}`);
  await ask.getByRole("button", { name: "Go back and change it" }).click();
  await expect(ask).toHaveCount(0);
  // Nothing was saved and nothing typed was lost.
  await expect(form.getByLabel("Consultant")).toHaveValue("Dr. Second");
  await expect(page.getByText(/Saved: Dr\. Second/)).toHaveCount(0);

  await form.getByRole("button", { name: "Save appointment" }).click();
  await ask.getByRole("button", { name: "Save anyway" }).click();
  // A press is dropped while the question fades, so wait until it has gone.
  await expect(ask).toHaveCount(0);
  await expect(page.getByText(/Saved: Dr\. Second/)).toBeVisible();
}

/** The yes already covers these times, so changing only the reason saves without asking. */
async function editWordsOnly(page: Page) {
  const card = page.locator("article.appointment-card").filter({ hasText: "Dr. Second" });
  await card.getByRole("button", { name: /Edit/ }).click();
  const form = page.locator("form.appointment-form");
  await expect(form.getByText("Two appointments at the same time")).toBeVisible();
  await form.getByLabel("Reason").fill("Follow-up");
  await form.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText(/Changes saved: Dr\. Second/)).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

test("a clash is asked about before saving, and staff are told on their bell", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await signIn(page, "sarah.mitchell");
  await scheduleTwoAtOnce(page, "desktop");
  await editWordsOnly(page);

  await page.getByRole("button", { name: /Sign out/ }).first().click();
  await signIn(page, "alex.morgan");
  await page.getByRole("button", { name: /notifications/i }).first().click();
  const bell = page.getByRole("dialog", { name: "Notifications" });
  const notice = bell.getByText(`${PERSON} sees Dr. First on Fri, Sep 18, 2026, 2:00 PM to 3:00 PM.`);
  await expect(notice).toBeVisible();
  await shot(page, "bell-desktop");
  await notice.click();
  // It opens the chart on the appointments themselves, not on allergies.
  await expect(page.getByRole("tab", { name: "Appointments", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#health-panel-appointments").getByRole("heading", { name: "Dr. First" })).toBeVisible();
  // Like every notice (T663), it does not belong to the page that was under the bell.
  await expect(page.getByRole("button", { name: "Back to individuals" })).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the same question fits a phone", async ({ page }) => {
    await page.goto("/");
    await signIn(page, "sarah.mitchell");
    await scheduleTwoAtOnce(page, "phone");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});
