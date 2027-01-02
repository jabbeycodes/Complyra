import { test, expect, fixDateOnly, type Page } from "./fixtures";
// For Back: the fixtures' fake clock hides the browser's own navigation entries
// (as in phone-screens-keep-place), so only the date is fixed.
import { test as realClockTest } from "@playwright/test";

/**
 * Team Schedule, My Schedule and the phone's Scheduling screen at 320, 360 and
 * 390px. "Next week" sat on a second line; a reload or Back lost the week;
 * Add shift opened its form several screens below the button; and after a
 * shift link, My Schedule's week buttons did nothing.
 */
test.setTimeout(120_000);
realClockTest.setTimeout(120_000);
const WIDTHS = [[320, 568], [360, 640], [390, 844]] as const;

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".msh-main")).toBeVisible({ timeout: 60_000 });
}
const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);

const SCREENS = [
  { name: "Team Schedule", address: "hub/team-schedule", card: "Team schedule" },
  { name: "My Schedule", address: "hub/schedule", card: "My schedule" },
  { name: "Scheduling", address: "scheduling", card: null },
] as const;
type Screen = (typeof SCREENS)[number];
const TEAM = SCREENS[0];

const card = (page: Page, screen: Screen) =>
  screen.card ? page.getByRole("region", { name: screen.card, exact: true }) : page.locator(".msh-main");
const weekButton = (page: Page, screen: Screen, name: RegExp) => card(page, screen).getByRole("button", { name });
const next = (page: Page, screen: Screen) => weekButton(page, screen, /^Next week/);
/** The line that names the week on screen. */
const week = (page: Page, screen: Screen) =>
  screen.card ? card(page, screen).getByText(/^Week of /) : card(page, screen).locator(".msh-weeknav + p");
const weekName = async (page: Page, screen: Screen) =>
  /^(Week of \w+ \d+, \d+|\w+, \w+ \d+ to \w+, \w+ \d+)/.exec(await week(page, screen).innerText())![0];

async function openScreen(page: Page, screen: Screen) {
  await go(page, screen.address);
  await expect(week(page, screen)).toBeVisible({ timeout: 30_000 });
}
const sideways = (page: Page) => page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth);

/** Between the bar at the top and the bar at the bottom, with nothing over it. */
const inTheClear = (page: Page, selector: string) => page.locator(selector).first().evaluate((element) => {
  const box = element.getBoundingClientRect();
  return [box.top + 2, box.bottom - 2].every((y) => {
    const top = document.elementFromPoint(box.left + Math.min(box.width / 2, 20), y);
    return Boolean(top && (element.contains(top) || top.contains(element)));
  });
});

for (const [width, height] of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("the three week buttons are whole, 48px and on one line, and nothing runs sideways", async ({ page }) => {
      await signIn(page);
      for (const screen of SCREENS) {
        await openScreen(page, screen);
        const boxes = [];
        for (const name of [/^(‹ Prev week|Previous week)$/, /^This week$/, /^Next week/]) {
          const button = weekButton(page, screen, name);
          boxes.push((await button.boundingBox())!);
          expect(await button.evaluate((one) => one.scrollWidth <= one.clientWidth + 1), `${screen.name} words fit`).toBe(true);
        }
        expect(new Set(boxes.map((box) => Math.round(box.y))).size, `${screen.name} on one line`).toBe(1);
        for (const [index, box] of boxes.entries()) {
          expect(Math.min(box.width, box.height), screen.name).toBeGreaterThanOrEqual(48);
          expect(box.x + box.width, screen.name).toBeLessThanOrEqual(index < 2 ? boxes[index + 1].x : width);
        }
        expect(await sideways(page), screen.name).toBeLessThanOrEqual(0);
      }
    });

    test("a reload keeps the week, and This week goes back to today's", async ({ page }) => {
      await signIn(page);
      for (const screen of SCREENS) {
        await openScreen(page, screen);
        const start = await weekName(page, screen);
        await next(page, screen).click();
        await next(page, screen).click();
        const picked = await weekName(page, screen);
        expect(picked).not.toBe(start);
        // Twice: the phone shell writes its entry anew on arrival.
        for (let again = 0; again < 2; again++) {
          await page.reload();
          await expect(week(page, screen)).toContainText(picked, { timeout: 30_000 });
        }
        await weekButton(page, screen, /^This week$/).click();
        await page.reload();
        await expect(week(page, screen)).toContainText(start, { timeout: 30_000 });
      }
    });

    test("Add shift opens its form where the person is looking, and says NOT READY in full", async ({ page }) => {
      await signIn(page);
      await openScreen(page, TEAM);
      const team = card(page, TEAM);
      const add = team.getByRole("button", { name: "Add shift" });
      await add.click();
      const form = team.getByRole("group", { name: "Add shift" });
      const title = form.getByLabel("Title", { exact: true });
      await expect(title).toBeFocused();
      await expect(form.getByRole("heading", { name: "Add shift" })).toBeInViewport();
      await expect.poll(() => inTheClear(page, ".hub-shift-form h3")).toBe(true);
      await expect.poll(() => inTheClear(page, ".hub-shift-form input")).toBe(true);

      await form.getByLabel("Assign to").click();
      const person = page.getByRole("option", { name: /NOT READY/ }).first();
      // The words, in one piece on one line, inside the list.
      const words = await person.evaluate((option) => {
        const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        while (walk.nextNode()) {
          const at = walk.currentNode.nodeValue!.indexOf("NOT READY");
          if (at < 0) continue;
          range.setStart(walk.currentNode, at);
          range.setEnd(walk.currentNode, at + "NOT READY".length);
        }
        const box = range.getBoundingClientRect();
        return { text: range.toString(), left: box.left, right: box.right };
      });
      expect(words.text).toBe("NOT READY");
      expect(words.left).toBeGreaterThanOrEqual(0);
      expect(words.right).toBeLessThanOrEqual(width);
      // Escape closes the list first, and only the list.
      await page.keyboard.press("Escape");
      await expect(page.getByRole("option")).toHaveCount(0);
      await expect(form).toBeVisible();
      await form.getByLabel("Assign to").click();
      await person.click();
      await expect(form.getByText("NOT READY", { exact: true })).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      // Something was entered, so Escape asks before it goes.
      await title.press("Escape");
      await page.getByRole("button", { name: "Keep editing" }).click();
      // Back to the field it was in.
      await expect(title).toBeFocused();
      // Focus is back while the question is still fading, and until it has gone
      // a press on the page behind it is swallowed.
      await expect(page.locator(".modal-backdrop")).toHaveCount(0);
      await expect(form).toBeVisible();
      await form.getByRole("button", { name: "Cancel" }).click();
      await expect(form).toHaveCount(0);
      await expect(add).toBeFocused();
      await expect(add).toBeInViewport();
    });

    test("a row far down opens the same form in view, Cancel returns to the row, and a save says so in view", async ({ page }) => {
      await signIn(page);
      await openScreen(page, TEAM);
      const team = card(page, TEAM);
      const edit = team.getByRole("button", { name: /^(Edit|Correct past) shift/ }).last();
      await edit.click();
      const form = team.getByRole("group", { name: /^(Edit shift|Correct a past shift)$/ });
      await expect(form.getByLabel("Title", { exact: true })).toBeFocused();
      await expect.poll(() => inTheClear(page, ".hub-shift-form h3")).toBe(true);
      await form.getByRole("button", { name: "Cancel" }).click();
      await expect(edit).toBeFocused();
      await expect(edit).toBeInViewport();

      await next(page, TEAM).click();
      await team.getByRole("button", { name: "Add shift" }).click();
      await team.getByRole("button", { name: "Save shift" }).click();
      const saved = team.getByText("Saved as a draft. Staff cannot see it until you publish it.");
      await expect(saved).toBeInViewport();
      await expect.poll(() => inTheClear(page, ".sched-saved")).toBe(true);
      await expect(team.getByRole("button", { name: "Add shift" })).toBeFocused();
    });

    test("Team Schedule keeps its house and staff filters through a reload", async ({ page }) => {
      await signIn(page);
      await openScreen(page, TEAM);
      const team = card(page, TEAM);
      const site = team.getByRole("combobox", { name: "Site", exact: true });
      // Shift rows read "Name · House"; the Site list itself also holds the names.
      await expect(team.getByText(/· Willow House/).first()).toBeVisible();
      await site.click();
      await page.getByRole("option", { name: "Cedar House" }).click();
      await expect(team.getByText(/· Willow House/)).toHaveCount(0);
      await team.getByRole("button", { name: "Staff filter", exact: true }).click();
      await page.getByRole("checkbox", { name: /Alex Morgan/ }).first().click();
      await page.keyboard.press("Escape");
      for (let again = 0; again < 2; again++) {
        await expect(site).toContainText("Cedar House", { timeout: 30_000 });
        await expect(team.getByRole("button", { name: "Staff filter, 1 selected" })).toBeVisible();
        await expect(team.getByText(/^Alex Morgan · Cedar House/).first()).toBeVisible();
        await expect(team.getByText(/· Willow House|^Taylor Reed · /)).toHaveCount(0);
        if (again === 0) await page.reload();
      }
    });

    test("a shift link goes to its week once, and the week buttons still work", async ({ page }) => {
      await signIn(page, "alex.morgan");
      const mine = SCREENS[1];
      await openScreen(page, mine);
      const shift = (await card(page, mine).locator("[id^=shift-]").last().getAttribute("id"))!;
      const itsWeek = await weekName(page, mine);
      // Followed twice: the second time goes there again.
      for (let again = 0; again < 2; again++) {
        await next(page, mine).click();
        await expect(week(page, mine)).not.toContainText(itsWeek);
        await page.evaluate((id) => dispatchEvent(new CustomEvent("complyrer:focus-shift", { detail: id.replace("shift-", "") })), shift);
        await expect(week(page, mine)).toContainText(itsWeek);
      }
      await next(page, mine).click();
      await expect(week(page, mine)).not.toContainText(itsWeek);
      await weekButton(page, mine, /^Previous week$/).click();
      await expect(week(page, mine)).toContainText(itsWeek);
    });
  });

  realClockTest(`${width}px: Back from another page finds the week and filters again`, async ({ page }) => {
    // On the live date, "this week" becomes the week picked below when Saturday ends mid-test.
    await fixDateOnly(page);
    await page.setViewportSize({ width, height });
    await signIn(page);
    for (const screen of SCREENS) {
      await openScreen(page, screen);
      const site = card(page, screen).getByRole("combobox", { name: "Site", exact: true });
      const staff = card(page, screen).getByRole("button", { name: "Staff filter, 1 selected" });
      if (screen === TEAM) {
        await site.click();
        await page.getByRole("option", { name: "Cedar House" }).click();
        await card(page, screen).getByRole("button", { name: "Staff filter", exact: true }).click();
        await page.getByRole("checkbox", { name: /Alex Morgan/ }).first().click();
        await page.keyboard.press("Escape");
      }
      await next(page, screen).click();
      const picked = await weekName(page, screen);
      await go(page, "appointments");
      await expect(week(page, screen)).toHaveCount(0);
      await page.goBack();
      await expect(week(page, screen)).toContainText(picked, { timeout: 30_000 });
      if (screen === TEAM) {
        await expect(site).toContainText("Cedar House");
        await expect(staff).toBeVisible();
      }
      // Opened anew, it starts on this week.
      await go(page, "appointments");
      await expect(week(page, screen)).toHaveCount(0);
      await openScreen(page, screen);
      await expect(week(page, screen)).not.toContainText(picked);
    }
  });
}
