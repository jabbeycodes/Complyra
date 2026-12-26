import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T792, sim 2026-12-25 19:28: "Yes / No / Refused only, no Partial". The tasks
 * were on the Independence scale; the plan's summary named the plan's default
 * method instead, and a saved Partial assist read "Scored" in the home's entries.
 */
const PLAN = /2026 ISP — Daily living supports/;
const CHOICES = "Independent / Verbal prompt / Partial assist / Full assist";
const shot = (name: string) => `${process.env.WALKTHROUGH_DIR}/${name}`;

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar, .msh-header").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
}

/** Scores the demo plan the way a published PCSP plan is: a scale on each task, Yes / No / Refused as the plan's default. */
async function scorePlan(page: Page, independenceTasks: number | "all") {
  await page.evaluate((count) => {
    const method = (id: string, name: string, scaleKey: string, captions: string[]) => ({
      id, name, scaleKey, createdBy: "", createdByName: "Complyrer", createdAt: "2026-01-01T00:00:00.000Z",
      levels: captions.map((caption, i) => ({ id: `${id}-${i}`, caption, shortLabel: caption[0], reportable: true, sortOrder: i })),
    });
    for (const key of Object.keys(localStorage)) {
      const saved = localStorage.getItem(key)!;
      if (!saved.includes('"ispPrograms"')) continue;
      const { db, ...rest } = JSON.parse(saved);
      const plan = db.ispPrograms.find((p: { name: string }) => p.name.endsWith("Daily living supports"));
      for (const row of [
        method("ynr", "Yes / No / Refused", "yes_no_refused", ["Yes", "No", "Refused"]),
        method("ind", "Independence scale", "independence", ["Independent", "Verbal prompt", "Partial assist", "Full assist"]),
      ]) db.ispScoringMethods.push({ ...row, agencyId: plan.agencyId });
      plan.scoringMethodId = "ynr";
      plan.goalService = "Live more independently at home";
      db.ispProgramTasks
        .filter((t: { programId: string }) => t.programId === plan.id)
        .forEach((task: Record<string, unknown>, i: number) => {
          task.scoringMethodId = count === "all" || i < count ? "ind" : "ynr";
        });
      localStorage.setItem(key, JSON.stringify({ ...rest, db }));
    }
  }, independenceTasks);
  await page.reload();
}

async function openPlans(page: Page) {
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /ISP Data/ }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).click();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [320, 390]) {
  test(`phone ${width}: the plan says its tasks can be scored Partial assist, and a saved one reads back everywhere`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "alex.morgan");
    await scorePlan(page, "all");
    await openPlans(page);

    const row = page.getByRole("button", { name: PLAN });
    await expect(row).toContainText("Independence scale");
    await expect(row).not.toContainText("Yes / No / Refused");
    await noSideways(page);
    await page.screenshot({ path: shot(`isp-partial-plans-${width}.png`), fullPage: true });
    await row.click();

    const scoring = page.getByRole("region", { name: "How tasks are scored" });
    await expect(scoring).toContainText(CHOICES);
    await noSideways(page);
    await scoring.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: shot(`isp-partial-entries-${width}.png`) });

    await page.getByRole("button", { name: "Create entry" }).click();
    await page.getByLabel("Start time").fill("07:00");
    await page.getByLabel("End time").fill("15:00");
    const task = page.locator(".msh-task").first();
    const partial = task.getByRole("button", { name: "Partial assist", exact: true });
    expect((await partial.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await partial.click();
    await expect(partial).toHaveAttribute("aria-pressed", "true");
    await noSideways(page);
    await task.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot(`isp-partial-form-${width}.png`) });
    await page.getByLabel(/What the person did/).fill("She washed her face and staff helped with her hair.");

    const addSignature = page.getByRole("button", { name: "Add your signature" });
    if (await addSignature.isVisible()) {
      await addSignature.click();
      await page.getByRole("tablist", { name: "Your signature" }).getByRole("tab", { name: "Type" }).click();
      await page.getByRole("tablist", { name: "Your initials" }).getByRole("tab", { name: "Type" }).click();
      await page.locator(".sig-consent input").check();
      await page.getByRole("button", { name: "Adopt signature" }).click();
      await expect(page.getByText(/Signature on file/)).toBeVisible({ timeout: 10_000 });
    }
    await page.getByRole("button", { name: "Save entry" }).click();

    // This person's entries.
    await page.getByRole("button", { name: /1 of 6 tasks scored/ }).first().click();
    await expect(page.locator(".msh-read")).toContainText("Partial assist");

    // The whole home's entries, after a reload so it is the stored value.
    await page.reload();
    await page.getByRole("button", { name: /All entries at/ }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: /She washed her face/ }).first().click();
    const scores = page.locator(".msh-read-section", { hasText: "Task scores" });
    await expect(scores).toContainText("Partial assist");
    await expect(scores).not.toContainText("Scored");
    await scores.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot(`isp-partial-home-entry-${width}.png`) });
  });
}

test("phone: a plan on two scales names both, and Yes / No tasks gain no Partial", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "alex.morgan");
  await scorePlan(page, 2);
  await openPlans(page);
  const row = page.getByRole("button", { name: PLAN });
  await expect(row).toContainText("Independence scale");
  await expect(row).toContainText("Yes / No / Refused");
  await row.click();
  const scoring = page.getByRole("region", { name: "How tasks are scored" });
  await expect(scoring.getByRole("listitem")).toHaveText([`Independence scale: ${CHOICES} · 2 tasks`, "Yes / No / Refused · 4 tasks"]);
  await scoring.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: shot("isp-partial-mixed-390.png") });
  await page.getByRole("button", { name: "Create entry" }).click();
  await expect(page.locator(".msh-task").nth(1).getByRole("button", { name: "Partial assist" })).toBeVisible();
  await expect(page.locator(".msh-task").nth(2).getByRole("button")).toHaveText(["Yes", "No", "Refused"]);
});

test("computer: the chart's plan card names the scales the tasks use", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, "sarah.mitchell");
  await scorePlan(page, 2);
  await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const setup = page.locator("#chart-isp-tasks");
  const card = setup.getByRole("region", { name: "How tasks are scored" }).first();
  // The chart's refresh can remount the plan card closed, so open it whenever it is.
  await expect(async () => {
    const configure = setup.getByRole("button", { name: "Configure" }).first();
    if (await configure.isVisible()) await configure.click({ timeout: 1_000 });
    await expect(card).toContainText(CHOICES, { timeout: 1_000 });
    await card.screenshot({ path: shot("isp-partial-setup-1440.png"), timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  const notes = page.locator("#chart-shift-notes");
  const scoring = notes.getByRole("region", { name: "How tasks are scored" });
  await expect(scoring).toContainText(CHOICES);
  await scoring.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: shot("isp-partial-notes-1440.png") });
});
