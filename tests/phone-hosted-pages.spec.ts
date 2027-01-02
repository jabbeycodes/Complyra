import { test, expect, type Page } from "./fixtures";
import { answerHostedHub, serveHostedHub } from "./hosted-hub";

/**
 * The four pages PR #625's phone sweep could not open: AI settings (the
 * operator's sign-in), the hub's own schedule, and Candidates and Cover
 * sheets (hosted only, see hosted-hub.ts). Checked at 320, 360 and 390px.
 */
test.setTimeout(120_000);
const WIDTHS = [390, 360, 320];
let hosted: Awaited<ReturnType<typeof serveHostedHub>>;
// One worker, one server; a failure does not skip the rest.
test.describe.configure({ mode: "default" });
test.beforeAll(async () => { hosted = await serveHostedHub(); });
test.afterAll(() => hosted?.close());
test.use({ viewport: { width: 390, height: 844 } });

async function signIn(page: Page, origin: string, code = "EVERGREEN-MO", user = "sarah.mitchell") {
  await page.goto(origin);
  await page.getByLabel("Provider code").fill(code, { timeout: 60_000 });
  await page.getByLabel("Username").fill(user);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (code !== "EVERGREEN-MO") return expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /Cedar House/ }).first().click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
}
const open = (page: Page, slug: string) => page.evaluate((to) => void (location.hash = `#/${to}`), slug);

/** Sideways scroll, words cut in two or running past their card, and small controls. */
const defects = (page: Page) => page.locator("main").first().evaluate((main) => {
  const bad: string[] = [];
  const past = document.scrollingElement!.scrollWidth - innerWidth;
  if (past > 0) bad.push(`the page scrolls sideways by ${past}px`);
  const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode, element = node.parentElement!, text = node.nodeValue ?? "";
    // On purpose: a one-time address is broken anywhere (T569), and a closed
    // select shortens its words as a native one does (AppSelect.css).
    if (!text.trim() || !element.checkVisibility() || element.closest(".candidate-share-url, .app-select-value-stack, option, [class*=hidden]")) continue;
    const range = document.createRange();
    for (const word of text.matchAll(/[\p{L}\d’']{3,}/gu)) {
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const boxes = [...range.getClientRects()].filter((box) => box.width > 0);
      if (boxes.some((box) => Math.abs(box.top - boxes[0].top) > 8)) bad.push(`"${word[0]}" is split`);
      const card = element.closest(".panel, .hub-card, .cover-doc, article")?.getBoundingClientRect();
      if (card && boxes.some((box) => box.right > card.right + 1)) bad.push(`"${word[0]}" runs past its card`);
    }
  }
  for (const control of main.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary")) {
    const box = control.getBoundingClientRect();
    if (box.width <= 1 || !control.checkVisibility()) continue;
    const label = control.matches("[type=checkbox], [type=radio]") ? (control as HTMLInputElement).labels?.[0] : null;
    const target = label?.getBoundingClientRect() ?? box;
    if (target.width < 47.5 || target.height < 47.5) {
      bad.push(`"${(label ?? control).innerText || control.getAttribute("aria-label")}" is ${Math.round(target.width)}x${Math.round(target.height)}`);
    }
  }
  return bad;
});

async function atEachWidth(page: Page, check?: () => Promise<void>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => defects(page), { message: `at ${width}px` }).toEqual([]);
    await check?.();
  }
}
/** The icon and the words share a line: the icon sits beside them, not above. */
const iconBeside = (page: Page, rows: string, icon: string) => page.locator(rows).evaluateAll((found, icon) =>
  found.filter((row) => (row as HTMLElement).checkVisibility()).map((row) => {
    const range = document.createRange();
    range.selectNodeContents(row);
    range.setStartAfter(row.querySelector(icon)!);
    const mark = row.querySelector(icon)!.getBoundingClientRect(), words = range.getBoundingClientRect();
    return mark.right <= words.left + 1 && mark.top < words.bottom && mark.bottom > words.top;
  }), icon);

test("AI settings: setting names stay in the card, and the saved message closes with a thumb", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "COMPLYRER-MO", "platform.owner");
  await open(page, "ai-settings");
  await expect(page.getByRole("region", { name: "Default model" })).toBeVisible();
  await atEachWidth(page);
  await page.getByRole("button", { name: "Save default model" }).click();
  const close = page.getByRole("button", { name: "Dismiss notification" }).first();
  const box = (await close.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
  await close.click();
  await expect(close).toBeHidden();
});

test("My Schedule: the week buttons share a line and Open is as wide as its word", async ({ page, baseURL }) => {
  await signIn(page, baseURL!);
  await open(page, "hub/schedule");
  const schedule = page.getByRole("region", { name: "My schedule" });
  const badge = schedule.locator(".hub-list-item > .hub-status").first();
  await expect(badge).toBeVisible();
  await atEachWidth(page, async () => {
    const tops = await schedule.locator(".hub-week-nav button").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top));
    expect(tops).toHaveLength(3);
    expect(new Set(tops).size).toBe(1);
    expect((await badge.boundingBox())!.width).toBeLessThan(100);
  });
});

test("Candidates: names, addresses and files break between words, and each day is a full target", async ({ page }) => {
  const unexpected = await answerHostedHub(page);
  await signIn(page, hosted.origin);
  await open(page, "hub/candidates");
  await expect(page.getByText("Document request for").first()).toBeVisible({ timeout: 30_000 });
  await atEachWidth(page);
  await page.getByRole("button", { name: "Open application" }).first().click();
  await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();
  await page.getByText("Approve and hire").click();
  await expect(page.locator(".candidate-intake-days label")).toHaveCount(7);
  await atEachWidth(page, async () => {
    const chips = await iconBeside(page, ".candidate-chip:has(> svg)", "svg");
    expect(chips.length).toBeGreaterThan(3);
    expect(chips).not.toContain(false);
  });
  // The hub asks for the reader's own onboarding too; that is not this page.
  expect(unexpected.filter((call) => !call.startsWith("my_employee_onboarding"))).toEqual([]);
});

test("Candidates: a filter's count is the cards that carry its words (T809)", async ({ page }) => {
  await answerHostedHub(page);
  await signIn(page, hosted.origin);
  await open(page, "hub/candidates");
  const filters = page.getByRole("group", { name: "Filter by stage or status" });
  await expect(page.getByText("Document request for").first()).toBeVisible({ timeout: 30_000 });
  const chips = (words: string) => page.locator("article .candidate-chip").getByText(words, { exact: true });
  await expect(chips("Application link revoked")).toHaveCount(2);
  await expect(chips("Request link revoked")).toHaveCount(2);
  await filters.getByRole("button", { name: "Application link revoked 2" }).click();
  await expect(page.getByText("Showing 2 of 10")).toBeVisible();
  await expect(chips("Application link revoked")).toHaveCount(2);
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidates-application-link-revoked-390.png`, fullPage: true });
  await filters.getByRole("button", { name: "Document requests 3" }).click();
  await expect(page.getByText("Showing 3 of 10")).toBeVisible();
  await expect(chips("Application link revoked")).toHaveCount(0);
  await expect(chips("Request link revoked")).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidates-document-requests-320.png`, fullPage: true });
});

test("Cover sheets: every step reads whole, and each choice sits beside its circle", async ({ page }) => {
  const unexpected = await answerHostedHub(page);
  await signIn(page, hosted.origin);
  await open(page, "hub/cover-sheets");
  const rows = page.locator(".cover-track-row");
  await expect(rows).toHaveCount(4, { timeout: 30_000 });
  await atEachWidth(page);
  for (let step = 0; step < 4; step++) {
    await rows.nth(step).click();
    await expect(rows.nth(step)).toHaveClass(/is-selected/);
    const title = page.locator(".cover-disclosure summary");
    await expect(title).toBeVisible();
    await atEachWidth(page, async () => {
      // The title has the card's width; its version goes under it.
      const [version, card] = await title.evaluate((one) =>
        [one.querySelector(".cover-hint")!, one].map((part) => part.getBoundingClientRect().left));
      expect(version - card).toBeLessThan(2);
      const icons = await page.locator(".cover-section-icon").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
      expect(icons).toEqual([36, 36, 36]);
      if (step === 0) expect(await iconBeside(page, ".cover-choice", "input")).toEqual(Array(6).fill(true));
    });
  }
  expect(unexpected.filter((call) => !call.startsWith("my_employee_onboarding"))).toEqual([]);
});
