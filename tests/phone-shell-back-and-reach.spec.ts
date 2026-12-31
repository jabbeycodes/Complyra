import { test as realClock } from "@playwright/test";
import { test, expect, hubSection, type Page } from "./fixtures";

/**
 * Phone findings of 2026-12-22: Back returns to the place a screen was left
 * at (T727), names typed with tags read as plain names (T728, T518), Print
 * and Download stay clear of the navigation (T726), Scheduling says where the
 * week's shifts are and Team Schedule fits the phone (T724), and the document
 * records and Binder Board have a door in More (T692).
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });
realClock.use({ viewport: { width: 390, height: 844 } });

async function toShellHome(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await atHome(page);
}
async function atHome(page: Page) {
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name, exact: true });
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
/** Scrolls, waits for the page to have noted it, and returns where it landed. */
async function leaveAt(page: Page, top: number) {
  await expect(async () => {
    await page.evaluate((to) => window.scrollTo({ top: to, behavior: "instant" }), top);
    expect(await scrollY(page)).toBeGreaterThan(150);
  }).toPass();
  await page.waitForTimeout(100);
  return scrollY(page);
}
/** Taps a row in the middle of the screen: reaching one out of view would move the page first. */
async function tapRowInView(page: Page) {
  const rows = page.locator(".msh-main .msh-row");
  const index = await rows.evaluateAll((all) =>
    all.findIndex((row) => row.getBoundingClientRect().top > 250 && row.getBoundingClientRect().bottom < 650));
  expect(index).toBeGreaterThanOrEqual(0);
  await rows.nth(index).click();
}
const openMore = async (page: Page, tile: string) => {
  await nav(page, "More").click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: new RegExp(`^${tile}`) }).click();
};

test("T727: Back and Forward return each screen to the place it was left at", async ({ page }) => {
  await toShellHome(page);
  const home = await leaveAt(page, 500);
  await nav(page, "Tasks").click();
  await expect(page.getByText("Your due and priority work")).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
  const tasks = await leaveAt(page, 220);

  await page.goBack();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeAttached();
  await expect.poll(() => scrollY(page)).toBe(home);
  await page.goForward();
  await expect(page.getByText("Your due and priority work")).toBeAttached();
  await expect.poll(() => scrollY(page)).toBe(tasks);

  // A tap still opens a screen at its top.
  await nav(page, "Home").click();
  await expect.poll(() => scrollY(page)).toBe(0);
});

test("T727: Back from a task returns to My Tasks where it was, not to the desktop Overview", async ({ page }) => {
  await toShellHome(page);
  await nav(page, "Tasks").click();
  const tasks = await leaveAt(page, 220);
  await tapRowInView(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Your due and priority work")).toBeAttached();
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect.poll(() => scrollY(page)).toBe(tasks);
  await page.goForward();
  await expect(page.locator(".topbar")).toBeVisible();
});

/** Longer than the 6 s the page used to wait before giving the place up. */
const SLOW_MS = 7_000;
/** The next Back shows nothing for a while, as when hosted rows load slowly. */
const slowNextBack = (page: Page) =>
  page.evaluate((ms) => {
    const hide = () => {
      const style = document.createElement("style");
      style.textContent = ".msh-main > *, .main > * { display: none !important }";
      document.head.append(style);
      window.setTimeout(() => style.remove(), ms);
    };
    window.addEventListener("popstate", hide, { once: true });
  }, SLOW_MS);
const reaches = (page: Page, top: number) =>
  expect.poll(() => scrollY(page), { timeout: SLOW_MS + 20_000 }).toBe(top);

// On the real clock: the fixtures' fixed clock also replaces performance, which
// is where the page reads that it was reloaded, and this waits out slow rows.
for (const width of [320, 360, 390]) {
  // Safari before 26.2 has no Navigation API; 360 stands in for it.
  const navigationApi = width !== 360;
  realClock.describe(`at ${width} wide`, () => {
    realClock.use({ viewport: { width, height: 844 } });
    realClock(`T727/T736: slow rows and a reload keep the place${navigationApi ? "" : ", without the Navigation API"}`, async ({ page }) => {
      if (!navigationApi) {
        await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined }));
      }
      await toShellHome(page);
      const home = await leaveAt(page, 500);
      await nav(page, "Tasks").click();
      await expect(page.getByText("Your due and priority work")).toBeVisible();
      await expect.poll(() => scrollY(page)).toBe(0);
      const tasks = await leaveAt(page, 220);

      await slowNextBack(page);
      await page.goBack();
      await reaches(page, home);
      await page.goForward();
      await reaches(page, tasks);

      await tapRowInView(page);
      await expect(page.locator(".topbar")).toBeVisible();
      await slowNextBack(page);
      await page.goBack();
      await reaches(page, tasks);
      await expect(page.locator(".topbar")).toHaveCount(0);

      await page.reload();
      await expect(page.getByText("Your due and priority work")).toBeAttached({ timeout: 30_000 });
      await reaches(page, tasks);
    });
  });
}

realClock("T727: scrolling while the page is still returning is the person's", async ({ page }) => {
  await toShellHome(page);
  await leaveAt(page, 500);
  await nav(page, "Tasks").click();
  await expect.poll(() => scrollY(page)).toBe(0);
  await page.goBack();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(150);
  // No touch, wheel or key: as a screen reader or a scrollbar moves the page.
  await page.evaluate(() => window.scrollTo({ top: 60, behavior: "instant" }));
  await page.waitForTimeout(100);
  // The page growing afterwards does not pull it back.
  await page.evaluate(() => {
    const more = document.createElement("div");
    more.style.height = "400px";
    document.body.append(more);
  });
  await page.waitForTimeout(500);
  expect(await scrollY(page)).toBe(60);
});

for (const width of [320, 360, 390]) test(`T728/T518: a name typed with tags reads as a plain name at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await toShellHome(page);
  const siteId = await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      let stored: { db?: { individuals?: { fullName: string; siteId: string }[] } };
      try {
        stored = JSON.parse(localStorage[key]);
      } catch {
        continue;
      }
      const person = stored?.db?.individuals?.find((row) => row.fullName === "Ellis Hart");
      if (!person) continue;
      person.fullName = "Ellis <b>Bold</b> Hart";
      localStorage[key] = JSON.stringify(stored);
      return person.siteId;
    }
    return null;
  });
  expect(siteId).not.toBeNull();
  await page.reload();
  await atHome(page);
  const clean = async () => {
    await expect(page.getByText("Ellis Bold Hart").first()).toBeAttached({ timeout: 20_000 });
    const tagged = await page.evaluate(() => {
      const found: string[] = [];
      for (const el of document.querySelectorAll("#root *")) {
        const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.nodeValue ?? "");
        for (const text of [...own, el.getAttribute("aria-label") ?? "", el.getAttribute("title") ?? ""]) {
          if (/<\/?b>/.test(text)) found.push(`${el.className}: ${text.trim()}`);
        }
      }
      return found;
    });
    expect(tagged).toEqual([]);
    // One or two letters that fit the circle.
    const garbled = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("#root [class*=avatar]")]
        .filter((el) => el.children.length === 0 && el.textContent?.trim())
        .filter((el) => !/^[\p{L}\p{N}]{1,2}$/u.test(el.textContent!.trim()) || el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.className}: ${el.textContent}`),
    );
    expect(garbled).toEqual([]);
  };
  await openMore(page, "Scheduling");
  await clean();
  await page.evaluate((id) => (location.hash = `#/sites/${id}`), siteId);
  await expect(page.locator(".site-hero-person").first()).toBeVisible();
  await clean();
  await expect(page.locator(".site-hero-person", { hasText: "Ellis" }).locator(".avatar")).toHaveText("EH");
  await page.evaluate(() => (location.hash = "#/dashboard"));
  await expect(page.getByRole("heading", { name: "Dashboard" }).first()).toBeVisible();
  await clean();
});

test("T726: an opened report's Print and Download are clear of the navigation", async ({ page }) => {
  await toShellHome(page);
  await openMore(page, "Report Library");
  await page.locator(".msh-main .msh-row", { hasText: /emergency sheet/i }).first().click();
  const bar = (await page.getByRole("navigation", { name: "Mobile" }).boundingBox())!;
  for (const name of ["Close", "Download", "Print"]) {
    const button = page.locator(".report-scope-card").getByRole("button", { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(48);
  }
});

test("T726: the chart's emergency sheet keeps its buttons clear at every scroll position", async ({ page }) => {
  await toShellHome(page);
  await nav(page, "People").click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  const card = page.locator(".emergency-sheet");
  await expect(card).toBeVisible({ timeout: 20_000 });
  const covered = await card.evaluate(async (el) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const hidden: number[] = [];
    const top = window.scrollY + el.getBoundingClientRect().top;
    // From the card's heading and state in view to its last line.
    for (let y = top - window.innerHeight + 260; y < top + 100; y += 40) {
      window.scrollTo({ top: y, behavior: "instant" });
      await frame();
      const bar = document.querySelector(".msh-bottomnav, .msh-bottomnav-remnant")!.getBoundingClientRect();
      for (const button of el.querySelectorAll("button")) {
        if (button.getBoundingClientRect().bottom > bar.top + 1) hidden.push(Math.round(y));
      }
    }
    return hidden;
  });
  expect(covered).toEqual([]);
});

test("T724: an empty house says where the week's shifts are, and Team Schedule fits the phone", async ({ page }) => {
  await toShellHome(page);
  await openMore(page, "Scheduling");
  await expect(page.locator(".msh-sched-card").first()).toBeVisible();
  // Leave the other house with nothing published.
  const taken = await page.evaluate(() => {
    let count = 0;
    const empty = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const shifts = (node as { shifts?: { siteId: string; status: string }[] }).shifts;
      if (!Array.isArray(shifts)) return Object.values(node).forEach(empty);
      for (const shift of shifts) {
        if (shift.siteId === shifts[0].siteId) continue;
        shift.status = "cancelled";
        count += 1;
      }
    };
    const root = JSON.parse(localStorage["complyrer.hr.v1"]);
    empty(root);
    localStorage["complyrer.hr.v1"] = JSON.stringify(root);
    return count;
  });
  expect(taken).toBeGreaterThan(0);
  const summary = page.locator(".msh-week-houses");
  await page.getByRole("combobox", { name: "House" }).click();
  await page.getByRole("option", { name: "Willow House" }).click();
  await expect(summary).toContainText(/Willow House: no shifts this week\. Other houses: \d+ shifts?\./);
  await summary.getByRole("button", { name: /^Show Cedar House \(\d+ shifts?\)$/ }).click();
  await expect(summary).toContainText(/Cedar House: \d+ shifts? this week/);
  await expect(page.locator(".msh-sched-card").first()).toBeVisible();

  await page.evaluate(() => (location.hash = "#/hub/team-schedule"));
  const days = page.locator(".hub-recurring-day");
  await expect(days).toHaveCount(7);
  const boxes = await days.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  boxes.forEach((box, i) => {
    expect(box.right).toBeLessThanOrEqual(390);
    if (i) expect(box.top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  });
});

test("T692: More opens the document records and the Binder Board", async ({ page }) => {
  await toShellHome(page);
  await openMore(page, "Documents");
  await expect(page.getByRole("heading", { name: "Documents", exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
  await openMore(page, "Binder Board");
  await expect(hubSection(page)).toHaveText("Binder Board");
});
