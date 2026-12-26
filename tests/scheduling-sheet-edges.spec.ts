import { test, expect, type Locator, type Page } from "./fixtures";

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

async function signIn(page: Page, view: "desktop" | "mobile") {
  await page.addInitScript(({ agency, sarah, alex, cedar, view }) => {
    localStorage.setItem("complyrer.viewMode", view);
    if (localStorage.getItem("complyrer.hr.v1")) return;
    localStorage.setItem("complyrer.hr.v1", JSON.stringify({ [agency]: { [sarah]: {
      shifts: [{
        id: "past", agencyId: agency, siteId: cedar, staffId: alex, title: "Past day", status: "published", notes: null,
        startsAt: "2026-09-11T07:00:00-05:00", endsAt: "2026-09-11T15:00:00-05:00", createdBy: sarah,
      }],
      punches: [], corrections: [], periods: [], approvals: [], documents: [], acks: [], timeOff: [], timeOffEvents: [],
      requirements: [], patterns: [], policies: [], ledger: [], overtimeRules: null, swaps: [], kioskTokens: [],
      credentials: [], missedReports: [], punchRules: null, remoteGrants: [], staffingSeeded: true, demoHubSeeded: true,
      demoAccountabilitySeeded: true, demoReadinessSeeded: true, demoBinderSeeded: true, demoPerformanceSeeded: true,
    } } }));
  }, { agency: AGENCY, sarah: SARAH, alex: ALEX, cedar: CEDAR, view });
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

/** The title is what is painted at every height from the sheet's top edge to the title's foot. */
async function expectNothingAboveTitle(sheet: Locator) {
  const seen = await sheet.evaluate(async (el) => {
    el.scrollTo({ top: (el.scrollHeight - el.clientHeight) / 2, behavior: "instant" });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const title = el.querySelector(".msh-sheet-title")!;
    const top = el.getBoundingClientRect().top;
    const strays: string[] = [];
    for (let y = top + 2; y < title.getBoundingClientRect().bottom - 1; y += 2) {
      const hit = document.elementFromPoint(innerWidth / 2, y);
      if (!hit || !title.contains(hit)) strays.push(`${Math.round(y - top)}px: ${hit?.className ?? "nothing"}`);
    }
    return { scrolled: el.scrollTop, strays, paint: getComputedStyle(title).backgroundColor };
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
    /** Darkest pixel in a strip just inside an edge, 255 = plain white. Clear of the words, at the far right. */
    const shade = async (edge: "top" | "bottom") => {
      const at = await box(list);
      const strip = await page.screenshot({
        clip: { x: at.x + at.width / 2 - 4, y: edge === "top" ? at.y + 2 : at.y + at.height - 5, width: 8, height: 3 },
      });
      return page.evaluate(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
        canvas.drawImage(image, 0, 0);
        return Math.min(...canvas.getImageData(0, 0, image.width, image.height).data);
      }, strip.toString("base64"));
    };
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/assign-people-${width}.png` });
    expect(await shade("bottom"), "more people below").toBeLessThan(245);
    expect(await shade("top"), "nothing above").toBeGreaterThan(250);
    await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "instant" }));
    await expect.poll(() => shade("top"), "more people above").toBeLessThan(245);
    expect(await shade("bottom"), "nothing below").toBeGreaterThan(250);

    // Open or closed, the way out is not under the list.
    const at = await box(list);
    const cancel = await box(sheet.getByRole("button", { name: "Cancel" }));
    expect(cancel.y >= at.y + at.height || cancel.y + cancel.height <= at.y).toBe(true);
    await page.keyboard.press("Escape");
    if (height < 700) await expectNothingAboveTitle(sheet);
  });
}

for (const [width, height] of [[320, 568], [390, 844], [1440, 900]] as const) {
  test(`desktop view at ${width}px: every part of the past-shift dialog is in reach`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, "desktop");
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
    await page.keyboard.press("Escape");
    if (width < 900) await page.locator(".mobile-menu").click();
    await page.locator(".sidebar").getByRole("button", { name: "Scheduling", exact: true }).click();
    await page.getByLabel("Filter by program site").selectOption("Cedar House");
    await page.getByRole("button", { name: "Correct past shift" }).click();
    const dialog = page.getByRole("dialog", { name: "Correct a past shift" });
    await expect(dialog.getByLabel("Shift ends")).toBeVisible();
    // Settled: it opens on a spring.
    await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/past-shift-dialog-${width}.png` });
    const edge = await box(dialog);
    const parts = dialog.locator(".coverage-draft").locator("select, input, textarea, button");
    expect(await parts.count()).toBeGreaterThanOrEqual(8);
    for (const part of await parts.all()) {
      const at = await box(part);
      const name = (await part.getAttribute("aria-label")) ?? (await part.innerText());
      expect(at.x + at.width, name).toBeLessThanOrEqual(edge.x + edge.width - 12);
      expect(Math.round(at.height), name).toBeGreaterThanOrEqual(48);
    }
    // Wide enough for "07:00 AM" and its clock.
    for (const name of ["Shift starts", "Shift ends"])
      expect((await box(dialog.getByLabel(name))).width, name).toBeGreaterThanOrEqual(140);
  });
}
