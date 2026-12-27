import type { Locator } from "@playwright/test";
import { test, expect, openHubSection, type Page } from "./fixtures";

/**
 * Scheduling sheets at phone width (sim, 2026-12-26). In a scrolled sheet the
 * rows showed above the title; the list of people stopped mid-row with nothing
 * to say it went on; and the desktop board's dialog cut off its right side at
 * 390px, with the shift's end time in the part nobody could reach.
 *
 * The clock is Saturday 2026-09-12, noon Central (fixtures.ts).
 */
test.setTimeout(90_000);

const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const SARAH = "00000000-0000-4000-8000-000000000201";
const ALEX = "00000000-0000-4000-8000-000000000203";

async function signIn(page: Page, view: "desktop" | "mobile", tonight = false) {
  await page.addInitScript(({ agency, sarah, alex, cedar, view, tonight }) => {
    localStorage.setItem("complyrer.viewMode", view);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts: [{
        id: "past", agencyId: agency, siteId: cedar, staffId: alex, title: "Past day", status: "published", notes: null,
        startsAt: "2026-09-11T07:00:00-05:00", endsAt: "2026-09-11T15:00:00-05:00", createdBy: sarah,
      }, ...(tonight ? [{
        id: "tonight", agencyId: agency, siteId: cedar, staffId: alex, title: "Tonight", status: "published", notes: null,
        startsAt: "2026-09-12T15:00:00-05:00", endsAt: "2026-09-12T23:00:00-05:00", createdBy: sarah,
      }] : [])],
      punches: [], corrections: [], periods: [], approvals: [], documents: [], acks: [], timeOff: [], timeOffEvents: [],
      requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [], kioskTokens: [],
      credentials: [], missedReports: [], punchRules: null, remoteGrants: [], staffingSeeded: true, demoHubSeeded: true,
      demoAccountabilitySeeded: true, demoReadinessSeeded: true, demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
  }, { agency: AGENCY, sarah: SARAH, alex: ALEX, cedar: CEDAR, view, tonight });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function openPhoneScheduling(page: Page) {
  await signIn(page, "mobile");
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ }).click();
}

const box = async (part: Locator) => (await part.boundingBox())!;

/** Darkest red in a strip just inside an edge, 255 = the plain list. Clear of the words, at the far right. */
async function shadeAt(page: Page, list: Locator, edge: "top" | "bottom") {
  const at = await box(list);
  const strip = await page.screenshot({
    clip: { x: at.x + at.width - 40, y: edge === "top" ? at.y + 2 : at.y + at.height - 5, width: 8, height: 3 },
  });
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    canvas.drawImage(image, 0, 0);
    return Math.min(...canvas.getImageData(0, 0, image.width, image.height).data.filter((_, i) => i % 4 === 0));
  }, strip.toString("base64"));
}
const SHADED = 242;
const PLAIN = 250;

/** The open list is on screen with its margin, and no row's words are cut off. */
async function expectListWhole(page: Page, list: Locator) {
  const at = await box(list);
  expect(at.x, "list's left edge").toBeGreaterThanOrEqual(8);
  expect(at.x + at.width, "list's right edge").toBeLessThanOrEqual(page.viewportSize()!.width - 8);
  const cut = await list.getByRole("option").evaluateAll((rows) =>
    rows.filter((row) => row.scrollWidth > row.clientWidth).map((row) => row.textContent));
  expect(cut, "rows cut off").toEqual([]);
}

/**
 * With more rows both ways, both edges are shaded, the one the highlighted row
 * lies across included. That row is the list's first or last.
 */
async function expectShadeAcrossHighlight(page: Page, list: Locator, edge: "top" | "bottom") {
  const left = await list.evaluate((el, edge) => {
    const row = el.querySelector("[data-highlighted]")!.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    el.scrollBy({ top: edge === "top" ? row.bottom - view.top - 10 : row.top - view.bottom + 10, behavior: "instant" });
    return { above: el.scrollTop, below: el.scrollHeight - el.clientHeight - el.scrollTop };
  }, edge);
  // Past the covers, which are 40px.
  expect(left.above, "rows above").toBeGreaterThanOrEqual(40);
  expect(left.below, "rows below").toBeGreaterThanOrEqual(40);
  for (const at of ["top", "bottom"] as const)
    await expect.poll(() => shadeAt(page, list, at), `${at} edge, highlighted row at the ${edge}`).toBeLessThan(SHADED);
}

/** The title is what is painted at every height from the sheet's top edge to the title's foot. */
async function expectNothingAboveTitle(sheet: Locator) {
  const seen = await sheet.evaluate(async (el) => {
    const body = el.querySelector(".msh-sheet-body")!;
    body.scrollTo({ top: (body.scrollHeight - body.clientHeight) / 2, behavior: "instant" });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const title = el.querySelector(".msh-sheet-title")!;
    const top = el.getBoundingClientRect().top;
    const strays: string[] = [];
    for (let y = top + 2; y < title.getBoundingClientRect().bottom - 1; y += 2) {
      const hit = document.elementFromPoint(innerWidth / 2, y);
      if (!hit || !title.contains(hit)) strays.push(`${Math.round(y - top)}px: ${hit?.className ?? "nothing"}`);
    }
    return { scrolled: body.scrollTop, strays, paint: getComputedStyle(title).backgroundColor };
  });
  expect(seen.scrolled, "the sheet scrolls").toBeGreaterThan(20);
  expect(seen.strays).toEqual([]);
  expect(seen.paint, "rows do not read through the title").toMatch(/^rgb\(/);
}

for (const [width, height] of [[320, 568], [360, 640], [390, 844]] as const) {
  test(`phone ${width}x${height}: no row shows above a scrolled sheet's title, and Save is clear of the list`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openPhoneScheduling(page);
    await page.getByRole("button", { name: "Correct past shift" }).click();
    const sheet = page.getByRole("dialog", { name: "Correct a past shift" });
    await expect(sheet.getByRole("radio").first()).toBeVisible();
    await expectNothingAboveTitle(sheet);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/correct-past-shift-${width}.png` });

    const save = sheet.getByRole("button", { name: "Save correction" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    const last = await box(sheet.getByRole("radio").last());
    expect((await box(save)).y - (last.y + last.height)).toBeGreaterThanOrEqual(8);
  });

  test(`phone ${width}x${height}: the list of people says when it goes on, and the form stays in the sheet`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openPhoneScheduling(page);
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: /^Assign a shift/ });
    const who = sheet.getByRole("combobox", { name: "Who is working" });
    await expect(who).toBeEnabled();
    const right = width - 16;
    for (const field of [who, sheet.getByLabel("Starts"), sheet.getByLabel("Ends")]) {
      const at = await box(field);
      expect(at.x + at.width).toBeLessThanOrEqual(right + 0.5);
    }
    // Both lists carry their arrow at the right edge.
    for (const name of ["Day", "Who is working"]) {
      const arrow = await box(sheet.getByRole("combobox", { name }).locator("svg"));
      expect(right - (arrow.x + arrow.width), name).toBeLessThanOrEqual(16);
    }

    await who.click();
    const list = page.getByRole("listbox");
    await expect(list).toBeVisible();
    await expect(list.getByRole("option").last()).not.toBeInViewport();
    await expectListWhole(page, list);
    const shade = (edge: "top" | "bottom") => shadeAt(page, list, edge);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/assign-people-${width}.png` });
    expect(await shade("bottom"), "more people below").toBeLessThan(SHADED);
    expect(await shade("top"), "nothing above").toBeGreaterThan(PLAIN);
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
    await expect.poll(() => shade("top"), "more people above").toBeLessThan(SHADED);
    expect(await shade("bottom"), "nothing below").toBeGreaterThan(PLAIN);

    // Open or closed, the way out is not under the list.
    const at = await box(list);
    const cancel = await box(sheet.getByRole("button", { name: "Cancel" }));
    expect(cancel.y >= at.y + at.height || cancel.y + cancel.height <= at.y).toBe(true);
    await page.keyboard.press("Escape");
    if (height < 700) await expectNothingAboveTitle(sheet);
  });
}

for (const [width, height] of [[320, 568], [360, 640], [390, 844]] as const) {
  test(`phone ${width}x${height}: the Day list opens on today, and its shade shows through the highlighted row`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openPhoneScheduling(page);
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    await page.getByRole("dialog", { name: /^Assign a shift/ }).getByRole("combobox", { name: "Day" }).click();
    const list = page.getByRole("listbox");
    // Today is the week's last day: the list opens at its end.
    await expect(list.getByRole("option", { name: /Today$/ })).toBeInViewport({ ratio: 0.9 });
    await expectListWhole(page, list);
    await expect.poll(() => shadeAt(page, list, "top"), "days above").toBeLessThan(SHADED);
    expect(await shadeAt(page, list, "bottom"), "nothing below").toBeGreaterThan(PLAIN);
    await expectShadeAcrossHighlight(page, list, "bottom");
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/assign-day-${width}.png` });
  });

  test(`Employee Hub at ${width}px: a long list is shaded where it goes on, a short one is plain`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, "desktop");
    await openFromDrawer(page, "Employee Hub");
    await openHubSection(page, "Team Schedule");
    await page.getByRole("button", { name: "Add shift" }).click();
    const form = page.locator(".hub-inline-form");
    const list = page.getByRole("listbox");
    // By role: the closed list, mounted once the mouse is over the field, is also named "All sites".
    await form.getByRole("combobox", { name: "Site", exact: true }).click();
    await expect(list).toBeVisible();
    expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight), "all the homes fit").toBeLessThanOrEqual(0);
    for (const edge of ["top", "bottom"] as const) expect(await shadeAt(page, list, edge), edge).toBeGreaterThan(PLAIN);
    await page.getByRole("option", { name: "Cedar House" }).click();

    await form.getByLabel("Assign to").click();
    await expect(list).toBeVisible();
    await expectListWhole(page, list);
    await expect.poll(() => shadeAt(page, list, "bottom"), "more people below").toBeLessThan(SHADED);
    expect(await shadeAt(page, list, "top"), "nothing above").toBeGreaterThan(PLAIN);
    await expectShadeAcrossHighlight(page, list, "top");
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/hub-assign-${width}.png` });
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
    await expect.poll(() => shadeAt(page, list, "bottom"), "nothing below").toBeGreaterThan(PLAIN);
  });
}

/** Desktop view: the sidebar, a drawer at phone width. */
async function openFromDrawer(page: Page, name: string) {
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
  if (page.viewportSize()!.width < 900) await page.locator(".mobile-menu").click();
  await page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
}

async function openBoard(page: Page, tonight = false) {
  await signIn(page, "desktop", tonight);
  await openFromDrawer(page, "Scheduling");
  await page.getByLabel("Filter by program site").selectOption("Cedar House");
}

/** Every field and button is whole, inside the dialog's margin and 48px high; the dialog is on screen. */
async function expectAllInReach(page: Page, dialog: Locator, shot: string) {
  await expect(dialog.getByLabel("Shift ends")).toBeVisible();
  // Settled: it opens on a spring.
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${shot}.png` });
  const edge = await box(dialog);
  expect(edge.x).toBeGreaterThanOrEqual(0);
  expect(edge.x + edge.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const parts = dialog.locator(".coverage-draft").locator("select, input, textarea, button");
  expect(await parts.count()).toBeGreaterThanOrEqual(8);
  for (const part of await parts.all()) {
    const at = await box(part);
    const name = (await part.getAttribute("aria-label")) ?? (await part.innerText());
    expect(at.x, name).toBeGreaterThanOrEqual(edge.x + 12);
    expect(at.x + at.width, name).toBeLessThanOrEqual(edge.x + edge.width - 12);
    expect(Math.round(at.height), name).toBeGreaterThanOrEqual(48);
  }
  // Wide enough for "07:00 AM" and its clock.
  for (const name of ["Shift starts", "Shift ends"])
    expect((await box(dialog.getByLabel(name))).width, name).toBeGreaterThanOrEqual(140);
}

for (const [width, height] of [[320, 568], [360, 640], [390, 844], [1440, 900]] as const) {
  test(`desktop view at ${width}px: every part of the past-shift dialog is in reach`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openBoard(page);
    await page.getByRole("button", { name: "Correct past shift" }).click();
    await expectAllInReach(page, page.getByRole("dialog", { name: "Correct a past shift" }), `past-shift-dialog-${width}`);
  });
}

for (const [width, height] of [[320, 568], [360, 640], [390, 844]] as const) {
  test(`desktop view at ${width}px: every part of the Add and Change dialogs is in reach, warnings and all`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openBoard(page, true);
    for (const [open, name] of [["Add someone", /^Add coverage/], ["Change", "Change this shift"]] as const) {
      await page.getByRole("button", { name: open, exact: true }).last().click();
      const dialog = page.getByRole("dialog", { name });
      // The longest choice, which is what once set the dialog's width.
      const who = dialog.getByLabel("Who is working");
      const longest = await who.evaluate((el: HTMLSelectElement) =>
        [...el.options].filter((row) => row.value && !row.disabled).sort((a, b) => b.text.length - a.text.length)[0].value);
      await who.selectOption(longest);
      await expect(dialog.getByText(/this week with this shift/)).toBeVisible();
      await expectAllInReach(page, dialog, `${open.split(" ")[0].toLowerCase()}-dialog-${width}`);
      // The dialog scrolls down to its last buttons, whole.
      for (const button of ["Save coverage", "Cancel"]) {
        const last = dialog.getByRole("button", { name: button, exact: true });
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "sideways").toBeLessThanOrEqual(0);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
  });
}
