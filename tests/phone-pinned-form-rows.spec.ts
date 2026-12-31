import { test, expect, reloadWithDemoEdit, type Locator, type Page } from "./fixtures";

/**
 * A form opened in the phone view (T800, T804, T826).
 * The navigation steps aside while a field has focus, and these forms open
 * with one focused. The strip it leaves stays blank, so the pinned Save row is
 * the last thing on the screen and never has the form's next fields under it.
 * A form opens with its heading in sight, below whatever is pinned at the top.
 */
test.setTimeout(90_000);

const SIZES = [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
  // The phone view on a computer: a 760px column in a wide window.
  { width: 1920, height: 959 },
] as const;

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await home(page);
}
async function home(page: Page) {
  const nav = page.getByRole("navigation", { name: "Mobile" });
  const picker = page.getByText("Select your home");
  await expect(nav.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(nav).toBeVisible();
}
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

/** Puts a control's top this far down the screen, with page left below to scroll. */
async function placeAt(control: Locator, y: number) {
  await control.evaluate((el, at) => {
    const room = document.createElement("div");
    room.style.height = "1500px";
    document.querySelector(".main-shell")!.append(room);
    scrollTo({ top: el.getBoundingClientRect().top + scrollY - at, behavior: "instant" });
  }, y);
}

/** What of the form can be seen or tapped below its pinned row. */
const below = (row: Locator) =>
  row.evaluate((el) => {
    const card = el.parentElement!;
    const box = el.getBoundingClientRect();
    const seen = new Set<string>();
    for (let y = box.bottom + 2; y < innerHeight; y += 6)
      for (let x = box.left + 4; x < box.right; x += 12) {
        const hit = document.elementFromPoint(x, y);
        if (hit && hit !== card && card.contains(hit)) seen.add(hit.id || hit.textContent!.trim().slice(0, 30) || hit.tagName);
      }
    return { typing: document.activeElement!.matches("input, select, textarea"), seen: [...seen], gap: innerHeight - box.bottom };
  });

for (const size of SIZES) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    for (const [name, hash, opener, form] of [
      ["Post coverage", "#/hub/open-shifts", "Post coverage", ".hub-inline-form"],
      ["New appointment", "#/appointments", "Add appointment", "form.appointment-form"],
    ] as const) {
      test(`${name}: nothing shows under the pinned row while a field has focus`, async ({ page }) => {
        await signIn(page);
        await go(page, hash);
        await page.getByRole("button", { name: opener }).click();
        const row = page.locator(`${form} > .clear-of-nav`);
        await expect(page.locator(`${form} :focus`)).toBeAttached();
        const fields = page.locator(`${form} :is(input:not([type="checkbox"]), select, textarea)`);
        let typed = 0;
        for (let i = 0; i < (await fields.count()); i += 1) {
          await fields.nth(i).focus();
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const seen = await below(row);
          // A list button's hidden field hands focus to its button; the bar stays for those.
          if (!seen.typing) continue;
          typed += 1;
          expect(seen.seen, `under the row, field ${i}`).toEqual([]);
          // The field itself is whole, above the row.
          const over = await row.evaluate((el) => document.activeElement!.getBoundingClientRect().bottom - el.getBoundingClientRect().top);
          expect(over, `field ${i} against the row`).toBeLessThanOrEqual(1);
        }
        expect(typed).toBeGreaterThan(4);
        await expect(page.getByRole("navigation", { name: "Mobile" })).toBeHidden();
        // One line of buttons, on the smallest phone too: two took a fifth of the screen.
        expect((await row.boundingBox())!.height).toBeLessThan(80);
      });

      test(`${name}: opens with its heading in sight and the row does not slip from a tap`, async ({ page }) => {
        await signIn(page);
        await go(page, hash);
        const button = page.getByRole("button", { name: opener });
        await expect(button).toBeVisible();
        await placeAt(button, 55);
        await button.evaluate((el) => (el as HTMLElement).click());
        await expect(page.locator(`${form} :focus`)).toBeAttached();
        const heading = (await page.locator(`${form} > :is(h3, strong)`).boundingBox())!;
        const header = (await page.locator(".topbar").boundingBox())!;
        expect(heading.y).toBeGreaterThanOrEqual(header.y + header.height);

        // Leaving the field brings the navigation back; the row stays put for the tap that did it.
        const row = page.locator(`${form} > .clear-of-nav`);
        const before = (await row.boundingBox())!.y;
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
        await expect(page.locator(".msh-bottomnav, .msh-bottomnav-remnant").first()).toBeVisible();
        expect(Math.abs((await row.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
      });
    }

    test("the chart's New appointment opens, and takes focus, below the Sections bar", async ({ page }) => {
      await signIn(page);
      await go(page, "#/individuals");
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      await page.getByRole("tab", { name: /Appointments/ }).first().click();
      const button = page.getByRole("button", { name: "New appointment" }).first();
      await placeAt(button, 100);
      await button.evaluate((el) => (el as HTMLElement).click());
      const form = page.locator("form.order-form");
      const date = form.locator('input[type="date"]').first();
      await expect(date).toBeFocused();
      const bar = async () => {
        const box = (await page.locator(".chart-section-nav").boundingBox())!;
        return box.y + box.height;
      };
      expect((await form.locator("strong").first().boundingBox())!.y).toBeGreaterThanOrEqual(await bar());

      // Half behind the bar, then reached by keyboard: it comes out from under it, label and all.
      await date.evaluate((el) => {
        (document.activeElement as HTMLElement).blur();
        const edge = document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom;
        scrollBy({ top: el.getBoundingClientRect().top - edge + 20, behavior: "instant" });
      });
      await date.focus();
      const label = (await form.locator("label", { has: page.locator('input[type="date"]') }).first().boundingBox())!;
      expect(label.y).toBeGreaterThanOrEqual((await bar()) - 1);
    });

    test("T826: the plan's acknowledge button is never cut by the navigation", async ({ page }) => {
      await signIn(page, "alex.morgan");
      await reloadWithDemoEdit(page, (db) => {
        for (const plan of db.ispPrograms) plan.requiresAcknowledgement = true;
      });
      await home(page);
      await page.getByRole("button", { name: /ISP Data/ }).first().click();
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      await page.getByRole("button", { name: /2026 ISP/ }).first().click();
      const button = page.getByRole("button", { name: "I have read the plan and tasks" });
      await expect(button).toBeAttached();
      const cut = await button.evaluate(async (el) => {
        const wrong: string[] = [];
        let whole = 0;
        const card = el.closest(".msh-ack")!.getBoundingClientRect();
        for (let y = Math.max(0, card.top + scrollY - innerHeight); y < card.bottom + scrollY - 100; y += 25) {
          scrollTo({ top: y, behavior: "instant" });
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const nav = document.querySelector(".msh-bottomnav-dock")!.getBoundingClientRect().top;
          const box = el.getBoundingClientRect();
          const shown = Number(getComputedStyle(el.parentElement!).opacity) > 0;
          if (shown && box.top < nav && box.bottom > nav + 1) wrong.push(`${Math.round(y)}: cut by ${Math.round(box.bottom - nav)}px`);
          if (shown && box.bottom <= nav + 1) whole += 1;
        }
        return { wrong, whole, height: el.getBoundingClientRect().height };
      });
      expect(cut.wrong).toEqual([]);
      expect(cut.whole).toBeGreaterThan(0);
      expect(cut.height).toBeGreaterThanOrEqual(48);
      await button.click();
      await expect(page.getByRole("button", { name: "Create entry" })).toBeVisible();
    });

    test("T826: nor is the same button on the chart", async ({ page }) => {
      await signIn(page, "alex.morgan");
      await reloadWithDemoEdit(page, (db) => {
        for (const plan of db.ispPrograms) plan.requiresAcknowledgement = true;
      });
      await home(page);
      await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /People/ }).click();
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      const panel = page.getByRole("region", { name: "Acknowledge the plan" });
      const button = panel.getByRole("button", { name: /I have read the plan and tasks/ });
      await expect(button).toBeAttached();
      const cut = await button.evaluate(async (el) => {
        const wrong: string[] = [];
        let whole = 0;
        const card = el.closest(".isp-ack-panel")!.getBoundingClientRect();
        // A frame of the whole chart is slow, so only where a cut can happen: the card coming in, and its end reaching the bar.
        const stops = [card.top, card.bottom - 100].flatMap((edge) => Array.from({ length: 7 }, (_, i) => edge + scrollY - innerHeight + 60 + i * 40));
        for (const y of stops) {
          scrollTo({ top: y, behavior: "instant" });
          // Twice: the bar may change height, and the row's scroll timeline follows a frame later.
          for (let n = 0; n < 2; n += 1) await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const bar = document.querySelector(".msh-bottomnav-remnant") ?? document.querySelector(".msh-bottomnav-dock")!;
          const nav = bar.getBoundingClientRect().top;
          const box = el.getBoundingClientRect();
          const shown = Number(getComputedStyle(el.parentElement!).opacity) > 0;
          if (shown && box.top < nav && box.bottom > nav + 1) wrong.push(`${Math.round(y)}: cut by ${Math.round(box.bottom - nav)}px`);
          if (shown && box.bottom <= nav + 1) whole += 1;
        }
        const row = el.getBoundingClientRect();
        const card2 = el.closest(".isp-ack-panel")!.getBoundingClientRect();
        return { wrong, whole, height: row.height, inside: row.left >= card2.left && row.right <= card2.right };
      });
      expect(cut.wrong).toEqual([]);
      expect(cut.whole).toBeGreaterThan(0);
      expect(cut.height).toBeGreaterThanOrEqual(48);
      expect(cut.inside, "the button stays inside its card").toBe(true);
      await button.click();
      await expect(page.getByRole("button", { name: "New shift note" })).toBeVisible();
    });
  });
}
