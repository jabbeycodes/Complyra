import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * Sim, 2026-12-29 and 2026-12-30.
 *
 * T830: Mobile view on a computer keeps the phone's sticky header at any window
 * width, but the room a jump leaves for it stopped at 720px, so headings came
 * to rest behind it. The end of every page is clear of the bottom navigation.
 * (The More sheet's Sign out is held by phone-chrome-overlap.spec.ts.)
 *
 * T801: a new ISP entry opened on the first shift of the day whatever the time.
 */
test.setTimeout(90_000);

const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";
const bar = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const open = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

async function signIn(page: Page, view: "mobile" | "desktop" = "mobile") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((pick) => localStorage.setItem("complyrer.viewMode", pick), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (view === "desktop") return expect(page.locator(".topbar")).toBeVisible();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(bar(page)).toBeVisible();
}

/**
 * The agency's own setting. With it on, a clock moved hours ahead signs the
 * person out within a second, and the open form goes with the session.
 */
async function turnOffIdleSignOut(page: Page) {
  await open(page, "#/settings");
  const security = page.getByRole("region", { name: "Session security" });
  const heading = security.locator(".disclosure-trigger");
  await expect(heading).toBeVisible();
  // Sections start closed on a phone.
  if ((await heading.getAttribute("aria-expanded")) === "false") await heading.click();
  await security.getByLabel("Disable automatic sign-out").check();
  await security.getByRole("button", { name: "Save idle timeout" }).click();
  await expect(page.getByRole("region", { name: "Notifications" }).getByText("Idle timeout saved.")).toBeVisible();
}

/** Headings a jump leaves behind the header, or needlessly far below it. */
const headings = (page: Page) =>
  page.evaluate(() => {
    const top = document.querySelector(".topbar, .msh-header")!;
    const wrong: string[] = [];
    let seen = 0;
    for (const el of document.querySelectorAll<HTMLElement>(":is(.msh-main, .main-shell) :is(h1, h2, h3, h4)")) {
      if (!el.offsetHeight || el.closest(".topbar")) continue;
      seen += 1;
      el.scrollIntoView({ block: "start", behavior: "instant" });
      const gap = Math.round(el.getBoundingClientRect().top - top.getBoundingClientRect().bottom);
      const more = scrollY < document.documentElement.scrollHeight - innerHeight - 1;
      // A line box may touch the edge by a rounded pixel; its letters do not.
      if (gap < -1) wrong.push(`${el.textContent}: ${-gap}px behind the header`);
      else if (gap > 40 && more && scrollY > 0) wrong.push(`${el.textContent}: ${gap}px below it`);
    }
    return { seen, wrong };
  });

/** How far the page's last content is above the navigation, at the very end. */
const roomAtEnd = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await frame();
    await frame();
    const nav = (document.querySelector(".msh-bottomnav-remnant") ?? document.querySelector(".msh-bottomnav-dock"))!;
    const low = [...document.querySelectorAll<HTMLElement>(":is(.msh-main, .main-shell) *")]
      .filter((el) => el.offsetHeight && !el.closest(".msh-bottomnav, .msh-bottomnav-dock, .msh-bottomnav-remnant"))
      .reduce((most, el) => Math.max(most, el.getBoundingClientRect().bottom), 0);
    return Math.round(nav.getBoundingClientRect().top - low);
  });

for (const [width, height] of [[320, 568], [390, 844], [721, 900], [1920, 959]] as const) {
  test(`T830 ${width}x${height}: a heading stops under the header, and the last card above the navigation`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page);
    for (const [hash, name] of [["", ""], ["#/appointments", "Appointments"], ["#/reports", "Report Library"], ["#/hub", "Employee Hub"]]) {
      if (hash) {
        await open(page, hash);
        await expect(page.locator(".topbar")).toContainText(name);
        await expect(page.locator(".main-shell :is(h1, h2)").first()).toBeVisible();
      }
      await expect
        .poll(async () => {
          const { seen, wrong } = await headings(page);
          return seen ? wrong : ["no headings yet"];
        }, `headings on ${hash || "home"}`)
        .toEqual([]);
      await expect.poll(() => roomAtEnd(page), `the end of ${hash || "home"}`).toBeGreaterThanOrEqual(16);
    }
  });
}

test("T830: the chart's own jump in Mobile view on a computer still stops right under its Sections bar", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 959 });
  await signIn(page);
  await open(page, ELLIS);
  await expect(page.locator(".chart-section-nav")).toBeVisible();
  const gap = await page.locator("#chart-shift-notes").evaluate((el) => {
    el.scrollIntoView({ block: "start", behavior: "instant" });
    return el.getBoundingClientRect().top - document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(60);
});

const TIMES = [
  { name: "8:38 PM", now: "2026-09-12T20:38:00-05:00", phone: ["2026-09-12", "3p–11p", "15:00", "23:00"], desk: ["2026-09-12", /^Evening/, "14:00", "22:00"] },
  { name: "2:10 AM", now: "2026-09-13T02:10:00-05:00", phone: ["2026-09-12", "11p–7a", "23:00", "07:00"], desk: ["2026-09-12", /^Overnight/, "22:00", "06:00"] },
] as const;

for (const { name, now, phone, desk } of TIMES) {
  for (const width of [390, 1920]) {
    test(`T801 phone view ${width}: Create entry at ${name} opens on the shift running then`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(now));
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      if (phone[2] === "23:00") await turnOffIdleSignOut(page);
      await open(page, "#/isp-data");
      await page.getByRole("button", { name: /Ellis Hart/ }).click();
      await page.locator(".msh-list .msh-row").filter({ hasText: "task" }).first().click();
      await page.getByRole("button", { name: "Create entry" }).click();
      const form = page.locator("form.msh-form");
      await expect(form.getByLabel("Date (Central)")).toHaveValue(phone[0]);
      await expect(form.locator(".msh-field", { hasText: "Shift" }).first()).toContainText(phone[1]);
      await expect(form.getByLabel("Start time")).toHaveValue(phone[2]);
      await expect(form.getByLabel("End time")).toHaveValue(phone[3]);
      await expect(form.getByText("cannot begin in the future")).toHaveCount(0);
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/isp-entry-${width}-${phone[2].slice(0, 2)}.png` });
      if (phone[2] === "23:00") {
        // A start after midnight is today's; a date someone picks is kept.
        await form.getByLabel("Start time").fill("00:30");
        await expect(form.getByLabel("Date (Central)")).toHaveValue("2026-09-13");
        await form.getByLabel("Date (Central)").fill("2026-09-11");
        await form.getByLabel("Start time").fill("23:00");
        await expect(form.getByLabel("Date (Central)")).toHaveValue("2026-09-11");
      }
      if (phone[2] === "23:00") {
        // A long-open draft keeps the date it opened with.
        await form.getByRole("button", { name: "Back", exact: true }).click();
        await page.getByRole("button", { name: "Create entry" }).click();
        await expect(form.getByLabel("Date (Central)")).toHaveValue("2026-09-12");
        await page.clock.setFixedTime(new Date("2026-09-13T23:10:00-05:00"));
        await form.getByLabel("Start time").fill("23:01");
        await expect(form.getByLabel("Date (Central)")).toHaveValue("2026-09-12");
      }
    });
  }

  test(`T801 desktop: New shift note at ${name} opens on the shift running then`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(now));
    await page.setViewportSize({ width: 1440, height: 1050 });
    await signIn(page, "desktop");
    if (desk[2] === "22:00") await turnOffIdleSignOut(page);
    await open(page, ELLIS);
    await page.getByRole("button", { name: "New shift note" }).click();
    await expect(page.getByLabel("Counts toward").locator("option:checked")).toHaveText(desk[1]);
    const form = page.locator("form.overview-editor", { hasText: "Counts toward" });
    await expect(form.getByLabel("Date", { exact: true })).toHaveValue(desk[0]);
    await expect(form.getByLabel("Begin time")).toHaveValue(desk[2]);
    await expect(form.getByLabel("End time")).toHaveValue(desk[3]);
    await expect(form.getByText("cannot begin in the future")).toHaveCount(0);
    await form.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/isp-note-desktop-${desk[2].slice(0, 2)}.png` });
    // Picking another shift brings that shift's hours with it.
    for (const [shift, begin, end] of [["Day", "06:00", "14:00"], ["Evening", "14:00", "22:00"], ["Overnight", "22:00", "06:00"]]) {
      const counts = form.getByLabel("Counts toward");
      await counts.selectOption((await counts.locator("option", { hasText: shift }).textContent())!);
      await expect(form.getByLabel("Begin time")).toHaveValue(begin);
      await expect(form.getByLabel("End time")).toHaveValue(end);
    }
    if (desk[2] === "22:00") {
      // A long-open draft keeps the date it opened with.
      await page.clock.setFixedTime(new Date("2026-09-13T23:10:00-05:00"));
      await form.getByLabel("Begin time").fill("22:01");
      await expect(form.getByLabel("Date", { exact: true })).toHaveValue("2026-09-12");
    }
  });
}
