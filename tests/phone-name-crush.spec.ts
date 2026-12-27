import { test, expect, type Page } from "./fixtures";

/**
 * PR #623's builder, 2026-12-26: at 320px the chart's Documents card broke a
 * document's name into two-letter lines ("Elli / s / Ha / rt"). A status that
 * never shrinks sat beside words that could shrink to nothing. The same shape
 * was in the shift-note table, Staff readiness and the dashboard's work rows.
 */
test.setTimeout(120_000);
const ELLIS = "00000000-0000-4000-8000-000000000101";
const ROWS = {
  documents: ".chart-documents-list > li",
  shiftNotes: "table.clinician-note tbody tr",
  staff: "tr:has(.readiness-verdict-block)",
  work: ".dash-row",
  managers: ".dash-manager-head",
};

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  // A computer lands on the dashboard, with no house to pick.
  if (page.viewportSize()!.width > 720) return expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}

const open = async (page: Page, slug: string, rows: string) => {
  await page.evaluate((to) => void (location.hash = `#/${to}`), slug);
  await expect(page.locator(rows).first()).toBeVisible({ timeout: 30_000 });
};

/** Every word drawn across more than one line, and every column of scraps. */
const crushed = (page: Page, rows: string) =>
  page.locator(rows).evaluateAll((found) => {
    const lines = (range: Range) => {
      const tops: number[] = [];
      for (const box of range.getClientRects()) {
        if (box.width > 0 && !tops.some((top) => Math.abs(top - box.top) < 8)) tops.push(box.top);
      }
      return tops.length;
    };
    const bad: string[] = [];
    for (const row of found) {
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const node = walk.currentNode;
        const text = node.nodeValue ?? "";
        if (!text.trim() || !node.parentElement!.checkVisibility()) continue;
        const range = document.createRange();
        for (const word of text.matchAll(/[\p{L}\d’']{3,}/gu)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          if (lines(range) > 1) bad.push(`"${word[0]}" is split in "${text.trim()}"`);
        }
        range.selectNodeContents(node);
        const count = lines(range);
        if (count >= 4 && text.trim().length / count < 7) bad.push(`${count} lines: "${text.trim()}"`);
      }
    }
    return bad;
  });

const pageFits = async (page: Page) =>
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the chart's documents and shift notes keep their words whole", async ({ page }) => {
      await signIn(page);
      await open(page, `plans/${ELLIS}`, ROWS.documents);
      await expect(page.locator(ROWS.shiftNotes).first()).toBeAttached({ timeout: 30_000 });
      expect.soft(await crushed(page, ROWS.documents)).toEqual([]);
      expect.soft(await crushed(page, ROWS.shiftNotes)).toEqual([]);
      await pageFits(page);

      // The status stays inside the card, under or beside the name, never on it.
      for (const row of await page.locator(`${ROWS.documents}:has(> .badge)`).all()) {
        const [card, name, status] = await Promise.all(
          [row, row.locator(".chart-documents-main"), row.locator("> .badge")].map(async (part) => (await part.boundingBox())!),
        );
        expect(status.x + status.width).toBeLessThanOrEqual(card.x + card.width);
        expect(status.y >= name.y + name.height || status.x >= name.x + name.width).toBe(true);
      }

      // A long name, the way a real one reads: whole words, nothing cut off.
      const long = "Christopher Weatherington · PCSP 2026";
      const title = page.locator(".chart-documents-main > strong").first();
      await title.evaluate((el, text) => void (el.textContent = text), long);
      expect(await crushed(page, ROWS.documents)).toEqual([]);
      expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await pageFits(page);
    });

    test("staff readiness and dashboard rows keep their words whole", async ({ page }) => {
      await signIn(page);
      await open(page, "staff", ROWS.staff);
      expect.soft(await crushed(page, ROWS.staff)).toEqual([]);
      await pageFits(page);

      await open(page, "dashboard", ROWS.work);
      await expect(page.locator(ROWS.managers).first()).toBeAttached();
      expect.soft(await crushed(page, ROWS.work)).toEqual([]);
      expect.soft(await crushed(page, ROWS.managers)).toEqual([]);
      for (const target of await page.locator(`${ROWS.work}, ${ROWS.managers} button`).all()) {
        expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      }
      await pageFits(page);
    });
  });
}

test("on a computer the shift note is still a table", async ({ page }) => {
  await signIn(page);
  await open(page, `plans/${ELLIS}`, ROWS.documents);
  const note = page.locator("table.clinician-note[data-stack]").first();
  await expect(note).toBeAttached({ timeout: 30_000 });
  expect(await note.locator("tbody tr").first().evaluate((row) => getComputedStyle(row).display)).toBe("table-row");
  expect(await crushed(page, ROWS.shiftNotes)).toEqual([]);
});
