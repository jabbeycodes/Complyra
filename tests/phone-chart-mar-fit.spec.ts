import { test, expect, type Locator, type Page, openMobileMar, homePickerShown } from "./fixtures";

/**
 * On a phone the chart's "Code status" list ran to 370px on a 320 and 360px
 * screen, as did the lists in the shift-note form, and the MAR split dose words
 * ("capsu / le"), down to one letter a line beside "Log dose".
 */
test.use({ actionTimeout: 10_000 });
test.setTimeout(60_000);
const ELLIS = "#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page, username: string, home: RegExp) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: home }).first().click();
}
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

/** Fields and buttons that pass the inner edge of the box they are in. */
const pastTheEdge = (box: Locator) =>
  box.evaluate((el) => {
    const edge = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight) + 1;
    return [...el.querySelectorAll("form, fieldset, select, input, textarea, button")]
      .filter((field) => field.getBoundingClientRect().right > edge)
      .map((field) => `${field.tagName} ${field.closest("label")?.textContent?.slice(0, 30) ?? field.className}`);
  });

/** Words whose first and last letter are on different lines. */
const splitWords = (facts: Locator) =>
  facts.evaluateAll((lists) =>
    lists.flatMap((list) => {
      const split: string[] = [];
      const walk = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const lineOf = (at: number) => {
          const letter = document.createRange();
          letter.setStart(node!, at);
          letter.setEnd(node!, at + 1);
          return letter.getBoundingClientRect().top;
        };
        for (const word of node.textContent!.matchAll(/\S{2,}/g)) {
          if (lineOf(word.index + word[0].length - 1) > lineOf(word.index) + 4) split.push(word[0]);
        }
      }
      return split;
    }),
  );
async function expectWholeWords(facts: Locator) {
  await expect(facts.first()).toBeVisible();
  expect(await splitWords(facts)).toEqual([]);
  // The longest words an order commonly carries, wherever this row is.
  await facts.locator(".med-fact-value").evaluateAll((values) => {
    for (const value of values) value.textContent = "Subcutaneous, 20 milliequivalents";
  });
  expect(await splitWords(facts)).toEqual([]);
}

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });
    const shot = (page: Page, name: string) =>
      page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/phone-fit-${width}-${name}.png` });

    test("the chart's cover page and shift-note fields stay inside their cards", async ({ page }) => {
      await signIn(page, "sarah.mitchell", /Cedar House/);
      await page.getByRole("navigation", { name: "Mobile" }).waitFor();
      await page.evaluate((to) => void (location.hash = to), ELLIS);

      const code = page.getByLabel(/^Code status/);
      await expect(code).toBeVisible({ timeout: 30_000 });
      expect(await pastTheEdge(page.locator(".cover-fields"))).toEqual([]);
      expect((await code.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      // Still inside with the longest choice showing.
      await code.selectOption({ index: 1 });
      expect(await pastTheEdge(page.locator(".cover-fields"))).toEqual([]);
      await code.scrollIntoViewIfNeeded();
      await shot(page, "code-status");

      await page.getByRole("button", { name: "New shift note" }).click();
      const card = page.locator("#chart-shift-notes");
      const waiver = card.getByLabel("Waiver service");
      await expect(waiver).toBeVisible();
      expect(await pastTheEdge(card)).toEqual([]);
      expect((await waiver.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      await waiver.scrollIntoViewIfNeeded();
      await shot(page, "shift-note");
      await noSidewaysScroll(page);
    });

    test("the MAR keeps dose words whole on the pass card and the open pass", async ({ page }) => {
      await signIn(page, "james.wilson", /Willow House/);
      await openMobileMar(page);
      await page.getByRole("button", { name: /Reese Lang/ }).click();
      const pass = page.getByRole("button", { name: /8:00 AM/ });
      await expect(pass).toContainText("Dose 20 mg capsule");
      await pass.scrollIntoViewIfNeeded();
      await shot(page, "pass-card");
      await expectWholeWords(page.locator(".msh-tl-med .med-facts"));
      await noSidewaysScroll(page);

      await pass.click();
      await expect(page.locator(".msh-med-main").first()).toContainText("Dose 20 mg capsule");
      await shot(page, "pass");
      await expectWholeWords(page.locator(".msh-med-row .med-facts"));
      await noSidewaysScroll(page);
    });

    test("a PRN dose is whole and clear of Log dose", async ({ page }) => {
      await signIn(page, "sarah.mitchell", /Cedar House/);
      await openMobileMar(page);
      await page.getByRole("button", { name: /Ellis Hart/ }).click();
      await page.locator(".msh-mar-segment", { hasText: "PRN" }).click();
      const row = page.locator(".msh-med-line", { hasText: "Lorazepam" });
      const facts = row.locator(".med-facts");
      const log = row.getByRole("button", { name: "Log dose" });
      await expect(row).toContainText("Dose 0.5 mg tablet");
      await row.scrollIntoViewIfNeeded();
      await shot(page, "prn");
      await expectWholeWords(facts);
      const button = (await log.boundingBox())!;
      const text = (await facts.boundingBox())!;
      expect(button.height).toBeGreaterThanOrEqual(48);
      expect(button.y).toBeGreaterThanOrEqual(text.y + text.height);
      expect(button.x + button.width).toBeLessThanOrEqual(width);
      await noSidewaysScroll(page);
    });
  });
}
