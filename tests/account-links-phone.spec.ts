import { test, expect, type Locator, type Page } from "./fixtures";
import { shownActivationLink } from "./employee-activation";

/**
 * One-time account links end in a 64-character code with nowhere to break. On
 * a phone the activation link sat in a one-line field (none of the code was in
 * view) and the reset link ran past the dialog's edge. A link read or copied
 * off the screen was a dead link.
 */
test.setTimeout(120_000);
const TAP = 48;

async function openStaff(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => (location.hash = "#/staff"));
  await expect(page.getByLabel("Search staff")).toBeVisible();
}

/** Every character is inside the dialog and the screen, and selecting the text gives the exact link. */
async function expectWhole(text: Locator, link: string) {
  const seen = await text.evaluate((element) => {
    const node = element.firstChild as Text;
    const body = element.closest(".modal-body")!.getBoundingClientRect();
    const right = Math.min(body.right, document.documentElement.clientWidth);
    let inView = 0;
    for (let i = 0; i < node.length; i += 1) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      if (box.width > 0 && box.left >= body.left && box.right <= right + 0.5) inView += 1;
    }
    getSelection()!.selectAllChildren(element);
    const selected = getSelection()!.toString();
    getSelection()!.removeAllRanges();
    return { inView, selected };
  });
  expect(seen).toEqual({ inView: link.length, selected: link });
}

async function expectFits(page: Page, dialog: Locator, names: RegExp[]) {
  for (const name of names) {
    const box = (await dialog.getByRole("button", { name }).boundingBox())!;
    expect(box.height, `${name}: height`).toBeGreaterThanOrEqual(TAP);
    expect(box.width, `${name}: width`).toBeGreaterThanOrEqual(TAP);
    expect(box.x + box.width, `${name}: right edge`).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  const sideways = await dialog.locator(".modal-body").evaluate((body) => Math.max(
    body.scrollWidth - body.clientWidth,
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  ));
  expect(sideways).toBeLessThanOrEqual(0);
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const blockCopying = (page: Page) => page.evaluate(() => {
  navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"));
});

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });

    test("the activation link is whole, and copying it says so", async ({ page }) => {
      await openStaff(page);
      await page.getByRole("button", { name: "Add member" }).click();
      const dialog = page.getByRole("dialog", { name: "Add a member" });
      await dialog.getByLabel("Full name").fill("Test Employee");
      await dialog.getByLabel("Username").fill("test.employee");
      await dialog.getByLabel("Contact email").fill("employee@example.invalid");
      await dialog.getByRole("button", { name: "Create activation invitation" }).click();
      const link = await shownActivationLink(dialog);
      await expectWhole(dialog.locator(".candidate-share-url"), link);
      const copy = dialog.getByRole("button", { name: "Copy activation link" });
      await copy.click();
      await expect(dialog.getByRole("status")).toHaveText("Activation link copied.");
      expect(await clipboard(page)).toBe(link);
      await expectFits(page, dialog, [/Copy activation link/]);

      await blockCopying(page);
      await copy.click();
      await expect(dialog.getByRole("status")).toContainText("did not allow copying");
      expect(await page.evaluate(() => getSelection()!.toString())).toBe(link);
      await expectFits(page, dialog, [/Copy activation link/]);
    });

    test("the password reset link is whole once shown, and copying it says so", async ({ page }) => {
      await openStaff(page);
      await page.getByLabel("Search staff").fill("Alex Morgan");
      await page.getByRole("button", { name: "Manage access for Alex Morgan" }).click();
      const dialog = page.getByRole("dialog", { name: "Access for Alex Morgan" });
      await dialog.getByRole("button", { name: "Reset password" }).click();
      await dialog.getByLabel("Reason for reset").fill("Locked out of the phone app");
      await dialog.getByRole("button", { name: "Confirm password reset" }).click();
      await expectFits(page, dialog, [/^Show$/, /^Copy$/, /^Done$/]);
      await dialog.getByRole("button", { name: "Show", exact: true }).click();
      const shown = dialog.locator(".onetime-secret-value");
      const link = (await shown.textContent())!;
      expect(link).toMatch(/#\/set-password\/[0-9a-f]{64}$/);
      await expectWhole(shown, link);
      await dialog.getByRole("button", { name: "Copy", exact: true }).click();
      await expect(dialog.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
      expect(await clipboard(page)).toBe(link);
      await expectFits(page, dialog, [/^Hide$/, /^Cop(y|ied)$/, /^Done$/]);

      await blockCopying(page);
      await dialog.getByRole("button", { name: /^Cop(y|ied)$/ }).click();
      await expect(dialog.locator(".onetime-secret").getByRole("status")).toContainText("did not allow copying");
      await expectFits(page, dialog, [/^Hide$/, /^Copy$/, /^Done$/]);
    });
  });
}
