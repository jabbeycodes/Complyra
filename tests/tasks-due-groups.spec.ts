import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T837 (sim 2026-12-30): My Tasks was one flat list, and every task opened
 * the person's chart at its top with nothing to complete in sight. Tasks now
 * sit under due headings, and each opens where it is finished.
 */
test.setTimeout(90_000);

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function myTasks(page: Page, username: string) {
  await signIn(page, username);
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await bar(page).getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(page.getByText(/^Your due and priority work/)).toBeVisible();
}
const bar = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const task = (page: Page, text: string) => page.locator(".msh-main .msh-row", { hasText: text }).first();
/** One document in the chart's signing list, by its own heading. */
const document = (page: Page, name: string) =>
  page.locator(".obligation-list article", { has: page.locator("header h3", { hasText: name }) });
const tasksMarked = (page: Page) =>
  expect(bar(page).getByRole("button", { name: "Tasks", exact: true })).toHaveAttribute("aria-current", "page");
async function backToTasks(page: Page) {
  await page.goBack();
  await expect(page.getByText(/^Your due and priority work/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

for (const width of [320, 390]) {
  test.describe(`phone at ${width}`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("tasks sit under due headings that add up to the badge, and keep their status", async ({ page }) => {
      await myTasks(page, "sarah.mitchell");
      await expect(page.locator(".msh-main h2")).toHaveText(["Overdue (4)", "No due date (2)", "Needs review (2)"]);
      await expect(page.locator(".msh-main .msh-row")).toHaveCount(8);
      const overdue = page.getByRole("region", { name: "Overdue (4)" });
      await expect(overdue.getByRole("button").first()).toContainText("Overdue · was due Sep 10, 2026");
      const small = await page.locator(".msh-main .msh-row").evaluateAll((rows) =>
        rows.filter((row) => row.getBoundingClientRect().height < 48).length);
      expect(small).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("a requirement opens its details with the completion form", async ({ page }) => {
      await myTasks(page, "alex.morgan");
      await task(page, "Acknowledge updated PCSP").click();
      const details = page.getByRole("dialog", { name: "Requirement details" });
      await expect(details.getByRole("heading", { name: /Acknowledge updated PCSP/ })).toBeVisible();
      await expect(details.getByRole("button", { name: "Save completion evidence" })).toBeVisible();
      await backToTasks(page);
      // The details do not come back over the next page.
      await task(page, "Finish in-home training").click();
      await expect(page.locator(".individual-chart")).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    test("a document to sign opens the chart at that document", async ({ page }) => {
      await myTasks(page, "alex.morgan");
      await task(page, "Seizure protocol").click();
      const card = document(page, "Seizure protocol");
      await expect(card.getByRole("button", { name: "Review" })).toBeInViewport();
      await expect(card.getByRole("heading")).toBeInViewport();
      await tasksMarked(page);
      await backToTasks(page);
    });

    test("training opens the checklist", async ({ page }) => {
      await myTasks(page, "alex.morgan");
      await task(page, "Finish in-home training").click();
      const card = page.locator(".plan-stack .training-card");
      await expect(card.getByRole("heading", { name: "In-home training checklist" })).toBeInViewport();
      await expect(card.getByRole("checkbox").first()).toBeInViewport();
    });

    test("an acknowledgment sheet opens that sheet", async ({ page }) => {
      await myTasks(page, "alex.morgan");
      await task(page, "Sign PCSP 2026 · v2").click();
      await expect(page.getByRole("dialog", { name: "PCSP acknowledgment sheet" })).toBeVisible();
      await expect(page).toHaveURL(/#\/acknowledgments\/.+/);
      await backToTasks(page);
    });
  });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1920, height: 1050 } });

  test("Your work has the same headings and opens the document itself", async ({ page }) => {
    await signIn(page, "sarah.mitchell");
    const work = page.locator(".personal-queue");
    await expect(work.getByRole("heading", { level: 3 })).toHaveText(["Overdue (4)", "No due date (2)", "Needs review (2)"]);
    await work.getByRole("button", { name: /Seizure protocol/ }).click();
    await expect(document(page, "Seizure protocol").getByRole("heading")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Back to Overview" })).toBeAttached();
  });
});

test.describe("a home's own checks", () => {
  test.use({ viewport: { width: 1440, height: 1050 } });

  test("the site review and a missed month's checks open on that home, ready to fill in", async ({ page }) => {
    await signIn(page, "sarah.mitchell");
    await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
    await page.getByRole("button", { name: "Add a site" }).click();
    const form = page.getByRole("dialog", { name: "Add a program site" });
    await form.getByLabel("Site name").fill("Hemlock House");
    await form.getByLabel("Address").fill("9 Hemlock Court");
    await form.getByRole("button", { name: "Create site" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    const open = async (name: RegExp) => {
      await page.getByRole("button", { name: "Overview", exact: true }).click();
      await page.locator(".personal-queue").getByRole("button", { name }).click();
    };
    await open(/Confirm site-review checks.*Hemlock House/);
    await expect(page.getByRole("heading", { name: "Site review pack · Hemlock House" })).toBeInViewport();
    await open(/home safety report.*Hemlock House/i);
    await expect(page.getByRole("heading", { name: "Monthly home checks · Hemlock House" })).toBeInViewport();
    await expect(page.getByLabel("Home checks month")).toHaveValue("2026-09");

    // Next month September's report is still owed, and opens on September.
    await page.clock.setFixedTime(new Date("2026-10-05T12:00:00-05:00"));
    await signIn(page, "sarah.mitchell");
    await open(/Complete September 2026.s home safety report.*Hemlock House/);
    await expect(page.getByRole("heading", { name: "Monthly home checks · Hemlock House" })).toBeInViewport();
    await expect(page.getByLabel("Home checks month")).toHaveValue("2026-09");
    await expect(page.locator("#site-monthly").getByRole("button", { name: /Save/ }).last()).toBeEnabled();
  });
});
