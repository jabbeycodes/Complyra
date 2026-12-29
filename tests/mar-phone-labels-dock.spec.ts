import { test, expect, type Locator, type Page, openMobileMar, homePickerShown } from "./fixtures";

// T757: every fact staff check is labelled on the phone MAR before a dose is
// recorded. T758: nothing on it is cut by the bar above or the navigation
// below, on a phone and at the 760px column's full width (where the page's own
// scroll padding, a rule for up to 720px, does not apply).
test.use({ actionTimeout: 10_000 });

async function openEllis(page: Page) {
  await page.clock.setFixedTime(new Date("2026-09-12T13:30:00.000Z"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).click();
  await openMobileMar(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole("button", { name: /Ellis Hart/ }).click();
  await expect(page.locator(".msh-timeline")).toBeVisible();
}

/** Wholly between the header and the navigation's opaque band. */
async function expectBetweenBars(target: Locator) {
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.querySelector(".msh-header")!.getBoundingClientRect().bottom;
        const bottom = document.querySelector(".msh-bottomnav-dock")!.getBoundingClientRect().top;
        return { cutAbove: box.top < top, cutBelow: box.bottom > bottom };
      }),
    )
    .toEqual({ cutAbove: false, cutBelow: false });
}

const SIZES = [
  { width: 390, height: 844 },
  { width: 390, height: 664 },
  { width: 760, height: 900 },
  { width: 760, height: 600 },
];

for (const viewport of SIZES) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });
    const shot = (page: Page, name: string) =>
      page.screenshot({
        path: `${process.env.WALKTHROUGH_DIR}/t757-${viewport.width}x${viewport.height}-${name}.png`,
      });

    test("the pass card and the open pass label dose, route, time and directions", async ({ page }) => {
      await openEllis(page);
      const card = page.getByRole("button", { name: /8:00 AM/ });
      for (const label of ["Scheduled time", "Dose", "Route", "Directions"]) {
        await expect(card.getByText(label, { exact: true })).toBeVisible();
      }
      await expect(card).toContainText("Dose 500 mg tablet");
      await expect(card).toContainText("Route Oral");
      await expect(card).toContainText("Directions Twice daily (BID)");
      await shot(page, "card");
      await card.click();

      const row = page.locator(".msh-med-main", { hasText: "Levetiracetam" });
      for (const label of ["Dose", "Route", "Scheduled time", "Directions"]) {
        await expect(row.getByText(label, { exact: true })).toBeVisible();
      }
      await expect(row).toContainText("Scheduled time 8:00 AM Central");
      await shot(page, "pass");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });

    test("headings and the form's buttons stay clear of the header and the navigation", async ({ page }) => {
      await openEllis(page);
      // Chosen from a scrolled list, the person's page still starts at its top.
      await expectBetweenBars(page.locator(".msh-subheader"));

      // The day's last pass, tapped from the bottom of the list.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.locator(".msh-tl-button").last().click();
      await expectBetweenBars(page.locator(".msh-pass-title"));
      await page.getByRole("button", { name: /All passes/ }).click();

      await page.getByRole("button", { name: /8:00 AM/ }).click();
      await expectBetweenBars(page.locator(".msh-pass-title"));
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expectBetweenBars(page.locator(".msh-supply-row"));
      await page.locator(".msh-med-main", { hasText: "Levetiracetam" }).click();

      const form = page.locator("form.msh-form");
      for (const part of [".med-verify-person", ".allergy-line", ".msh-form-title", ".med-facts", ".msh-form-actions"]) {
        await expectBetweenBars(form.locator(part));
      }
      await shot(page, "form");
      const actions = form.locator(".msh-form-actions");
      const check = (await form.locator(".med-verify").boundingBox())!;
      expect((await actions.boundingBox())!.y).toBeGreaterThanOrEqual(check.y + check.height);

      // A tall screen shows the whole form: at its end the person is still there.
      if (viewport.height >= 844) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expectBetweenBars(form.locator(".med-verify-person"));
      }

      // The last field still scrolls clear of the held buttons.
      const confirm = form.getByRole("checkbox");
      await confirm.focus();
      await expect
        .poll(async () => {
          const box = (await confirm.boundingBox())!;
          return box.y + box.height <= (await actions.boundingBox())!.y;
        })
        .toBe(true);

      await form.getByRole("button", { name: "Back" }).click();
      await expectBetweenBars(page.locator(".msh-pass-title"));

      await page.getByRole("button", { name: /All passes/ }).click();
      await page.locator(".msh-mar-segment", { hasText: "PRN" }).click();
      await page.getByRole("button", { name: "Log dose" }).first().click();
      for (const part of [".med-verify-person", ".msh-form-title", ".msh-form-actions"]) {
        await expectBetweenBars(form.locator(part));
      }
      await form.getByRole("textbox").last().focus();
      await expect
        .poll(async () => {
          const box = (await form.getByRole("textbox").last().boundingBox())!;
          return box.y + box.height <= (await actions.boundingBox())!.y;
        })
        .toBe(true);
    });
  });
}
