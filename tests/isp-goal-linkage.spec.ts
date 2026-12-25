import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * Sim 2026-12-25: the ISP data view named no goal apart from the task
 * instructions, dropped the year from plan dates, and showed an empty today
 * without saying whether anything was due yet.
 * The clock is Sep 12 2026, noon Central: the day shift is still running.
 */
const PLAN = /2026 ISP — Daily living supports/;
const shot = (name: string) => `${process.env.WALKTHROUGH_DIR}/${name}`;

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar, .msh-header").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
}

/**
 * The demo plan is hand-made and has no goal. Make it a PCSP plan the way
 * publishing one does: tasks carry the outcome they came from, one does not.
 */
async function asPcspPlan(page: Page) {
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      const saved = localStorage.getItem(key)!;
      if (!saved.includes('"ispPrograms"')) continue;
      const meta = JSON.parse(saved);
      const plan = meta.db.ispPrograms.find((p: { name: string }) => p.name.endsWith("Daily living supports"));
      plan.sourceUploadId = "demo-pcsp";
      plan.goalService = "PCSP outcomes: Live more independently at home";
      const tasks = meta.db.ispProgramTasks.filter((t: { programId: string }) => t.programId === plan.id);
      tasks.forEach((task: Record<string, unknown>, i: number) => {
        task.section = "outcome";
        task.frequency = "per_shift";
        task.groupTitle = i === 0 ? "" : "Live more independently at home";
      });
      meta.db.shiftNotes = meta.db.shiftNotes.filter((n: { noteDate: string }) => n.noteDate !== "2026-09-12");
      localStorage.setItem(key, JSON.stringify(meta));
    }
  });
  await page.reload();
}

async function openPlanOnPhone(page: Page) {
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /ISP Data/ }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).click();
  const row = page.getByRole("button", { name: PLAN });
  await expect(row).toContainText("Jan 1, 2026 – Dec 31, 2026");
  await expect(row).toContainText("Today: Nothing due yet");
  await page.screenshot({ path: shot("isp-goal-plans-phone.png"), fullPage: true });
  await row.click();
}

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

for (const width of [320, 390]) {
  test(`phone ${width}: a DSP sees each task's goal, dates with the year, and what today still needs`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "alex.morgan");
    await asPcspPlan(page);
    await openPlanOnPhone(page);

    const today = page.getByRole("region", { name: "Today's entry" });
    await expect(today).toContainText("Sep 12, 2026");
    await expect(today.getByRole("listitem")).toHaveCount(3);
    await expect(today).toContainText("Not due yet. Due by 2:30 p.m.");

    const trigger = page.getByRole("button", { name: /Goals and tasks/ });
    expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await expect(page.getByRole("heading", { name: "Goal: Live more independently at home" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No goal recorded for this task" })).toBeVisible();
    // A DSP cannot save a goal, so is told who can instead of being given a button.
    await expect(page.getByRole("button", { name: "Add the goal" })).toHaveCount(0);
    await expect(page.getByText("A program manager adds it in the plan setup")).toBeVisible();
    await noSideways(page);
    await page.screenshot({ path: shot(`isp-goal-entries-${width}.png`), fullPage: true });

    await page.getByRole("button", { name: "Create entry" }).click();
    const lines = page.locator(".msh-task .isp-goal-line");
    await expect(lines.first()).toHaveText("No goal recorded for this task");
    await expect(lines.nth(1)).toHaveText("Goal: Live more independently at home");
    await noSideways(page);
    await page.screenshot({ path: shot(`isp-goal-form-${width}.png`), fullPage: true });
  });
}

test("phone: once the shift's grace has passed, the same empty day reads as due", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "alex.morgan");
  await asPcspPlan(page);
  await page.clock.setFixedTime(new Date("2026-09-12T14:45:00-05:00"));
  await page.reload();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /ISP Data/ }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).click();
  await expect(page.getByRole("button", { name: PLAN })).toContainText("Today: 1 shift entry due, not recorded");
  await page.getByRole("button", { name: PLAN }).click();
  const today = page.getByRole("region", { name: "Today's entry" });
  await expect(today).toContainText("Day: Due, not recorded. Was due by 2:30 p.m.");
  await expect(today).toContainText("Evening: Not due yet");
  await page.screenshot({ path: shot("isp-goal-due-phone.png"), fullPage: true });
});

test("phone: a program manager's Add the goal lands on the chart section that saves it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "sarah.mitchell");
  await asPcspPlan(page);
  await openPlanOnPhone(page);
  const add = page.getByRole("button", { name: "Add the goal" });
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await add.click();
  await expect(page.locator("#chart-isp-data")).toBeInViewport({ timeout: 15_000 });
  await page.screenshot({ path: shot("isp-goal-route-phone.png") });
});

test("computer: goals, the plan's dates and today sit with the shift notes, and setup says what is missing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, "sarah.mitchell");
  await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const setup = page.locator("#chart-isp-tasks");
  // The demo plan is hand-made with no goal: the card is open on the field that adds it.
  await expect(setup).toContainText("Jan 1, 2026 – Dec 31, 2026");
  await expect(setup.getByText("No goal recorded for this task").first()).toBeVisible();
  const goal = setup.getByLabel("Goal / service").first();
  await goal.fill("Live more independently at home");
  await setup.getByRole("button", { name: "Save report header" }).first().click();
  const notes = page.locator("#chart-shift-notes");
  await expect(notes).toContainText("Jan 1, 2026 – Dec 31, 2026");
  await expect(notes.getByRole("region", { name: "Today's entry" })).toContainText("Sep 12, 2026");
  await expect(notes.getByRole("heading", { name: "Plan goal: Live more independently at home" })).toBeVisible();
  // The card stays open after the save unless the chart's refresh remounts it
  // closed, so open it only when it is closed. The goal must show either way.
  await expect(async () => {
    const configure = setup.getByRole("button", { name: "Configure" }).first();
    if (await configure.isVisible()) await configure.click({ timeout: 1_000 });
    await expect(setup.getByText("Plan goal: Live more independently at home").first()).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await setup.screenshot({ path: shot("isp-goal-setup-1440.png") });
  await notes.screenshot({ path: shot("isp-goal-notes-1440.png") });
});
