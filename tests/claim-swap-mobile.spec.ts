import { test, expect, type Page } from "./fixtures";

/**
 * T650–T653 (simulation, 2026-12-21): the open-shift path from the schedule
 * to the person who can take it, the swap board's reasons and the manager's
 * on-behalf post, appointment reminders, and the phone schedule's address,
 * postings and sign-out. Demo sign-ins only.
 */
const SARAH = "00000000-0000-4000-8000-000000000201";
const WILLOW = "00000000-0000-4000-8000-000000000012";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t650-${name}.png`, fullPage: true });

async function signIn(page: Page, view?: "desktop") {
  await page.addInitScript(
    ({ view, user, site }) => {
      if (view) localStorage.setItem("complyrer.viewMode", view);
      localStorage.setItem(`complyrer.mobileSite.${user}`, site);
    },
    { view, user: SARAH, site: WILLOW },
  );
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

const sidebar = (page: Page) => page.locator(".sidebar");

/** Post next week's first open block from the coverage board. */
async function offerFirstOpenHours(page: Page) {
  await sidebar(page).getByRole("button", { name: "Scheduling", exact: true }).click();
  await page.getByLabel("Filter by program site").selectOption("Willow House");
  const board = page.locator("section.coverage-board");
  await board.getByRole("button", { name: "Next week" }).click();
  const day = board.locator(".coverage-day").first();
  await day.getByRole("button", { name: "Offer open hours to staff" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Who is working")).toHaveValue("__open__");
  await dialog.getByRole("button", { name: "Save coverage" }).click();
  await expect(day.getByText("Posted, waiting for someone")).toBeVisible();
  return { board, day };
}

test("open hours are offered from the board, listed in Open Shifts, and cancelled only after a named consequence", async ({ page }) => {
  await signIn(page, "desktop");
  const { board, day } = await offerFirstOpenHours(page);
  await shot(page, "board-desktop");

  await page.locator(".right-now-segment", { hasText: "Open shifts today" }).click();
  await expect(page.getByRole("tab", { name: /^Open Shifts/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/are not offered to staff until you post them/)).toBeVisible();
  await page.getByRole("button", { name: "Post coverage" }).click();
  await expect(page.locator("#open-shift-site [data-slot=select-value]")).toHaveText("Choose a program site");
  await shot(page, "open-shifts-desktop");

  await page.getByRole("link", { name: "See uncovered hours on Scheduling" }).click();
  await page.getByLabel("Filter by program site").selectOption("Willow House");
  await board.getByRole("button", { name: "Next week" }).click();
  await day.getByRole("button", { name: "Cancel posting" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Cancel this posting?" });
  await expect(confirm.getByText(/these hours stay without cover/)).toBeVisible();
  await confirm.getByRole("button", { name: "Keep it open" }).click();
  // A press is dropped while the question fades, so wait until it has gone.
  await expect(confirm).toHaveCount(0);
  await expect(day.getByText("Posted, waiting for someone")).toBeVisible();
  await day.getByRole("button", { name: "Cancel posting" }).click();
  await confirm.getByRole("button", { name: "Yes, cancel the posting" }).click();
  await expect(day.getByText("Posted, waiting for someone")).toHaveCount(0);
});

test("the swap board says what can be offered and lets a manager post for staff", async ({ page }) => {
  await signIn(page, "desktop");
  await page.goto("/#/hub/schedule");
  await expect(page.getByRole("heading", { name: "Post a shift for swap" })).toBeVisible();
  await expect(page.getByText(/A shift can be offered when it is published and has not started/)).toBeVisible();
  await page.getByRole("combobox", { name: "Whose shift" }).click();
  await page.getByRole("option").nth(1).click();
  await expect(page.getByText("Their shift to offer")).toBeVisible();
  await shot(page, "swap-desktop");
});

test("an appointment shows when, who and how it reminds", async ({ page }) => {
  await signIn(page, "desktop");
  await sidebar(page).getByRole("button", { name: "Appointments", exact: true }).click();
  await page.getByRole("button", { name: /(Add|New|Schedule).*appointment/i }).first().click();
  const reminders = page.getByRole("group", { name: "Reminders" });
  await expect(reminders.getByRole("checkbox", { name: "The day before" })).toBeChecked();
  await expect(reminders.getByText(/No text or email is sent/)).toBeVisible();
  await shot(page, "reminders-desktop");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the schedule keeps its own address, shows postings, and More signs out", async ({ page }) => {
    await signIn(page);
    await page.getByRole("button", { name: "More", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "More" });
    await sheet.getByRole("button", { name: /^Scheduling/ }).click();
    await expect(page).toHaveURL(/#\/scheduling$/);
    await expect(page.getByRole("button", { name: "This week" })).toBeVisible();

    // A posting made elsewhere (the desktop board) shows here too.
    await page.evaluate(
      ({ site, by }) => {
        const agency = "00000000-0000-4000-8000-000000000001";
        const key = "complyra.openShifts.v1";
        const all = JSON.parse(localStorage.getItem(key) ?? "{}");
        const bucket = (all[agency] ??= { shifts: [], responses: [], awards: [] });
        bucket.shifts.push({
          id: "phone-posting", agencyId: agency, siteId: site, title: "Evening cover", kind: "temporary",
          audience: "site", startsAt: "2026-09-13T20:00:00Z", endsAt: "2026-09-14T02:00:00Z", daysOfWeek: [],
          startTime: null, endTime: null, startsOn: null, weeklyHours: null, slots: 1, filledCount: 0,
          pickupMode: "first_come", status: "open", notes: "", postedBy: by, createdAt: "2026-09-12T12:00:00Z",
        });
        localStorage.setItem(key, JSON.stringify(all));
      },
      { site: WILLOW, by: SARAH },
    );
    await page.reload();
    await expect(page).toHaveURL(/#\/scheduling$/);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    const posting = page.locator(".msh-sched-card", { hasText: "Evening cover" });
    if (!(await posting.first().isVisible().catch(() => false))) {
      await page.getByRole("button", { name: /Next week/ }).click();
    }
    await expect(posting.first().getByText("Posted, waiting for someone")).toBeVisible();
    await shot(page, "schedule-phone");
    await posting.first().getByRole("button", { name: "Cancel posting" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes, cancel the posting" }).click();
    await expect(posting).toHaveCount(0);
    // The posting goes while the confirm is still fading, and the dialog
    // ignores a tap on its fading backdrop; tap Home once it has closed.
    await expect(page.locator(".modal-backdrop")).toHaveCount(0);

    await page.getByRole("button", { name: "‹ Home", exact: true }).click();
    await expect(page).not.toHaveURL(/scheduling/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/scheduling$/);
    await expect(page.getByRole("button", { name: "This week" })).toBeVisible();

    await page.getByRole("button", { name: "More", exact: true }).click();
    await shot(page, "more-phone");
    await sheet.getByRole("button", { name: /^Sign out/ }).click();
    await expect(page.getByLabel("Provider code")).toBeVisible();
  });
});
