import { test, expect, homePickerShown, type Locator, type Page } from "./fixtures";
import { blockCopying, clipboard, expectFits, expectWhole, shownSigningLink } from "./one-time-link";

/**
 * The consent signing link ends in a 64-character code. Both screens that
 * issue it showed it in a one-line field, so on a phone at most 5 of those
 * characters were in view and a link read off the screen was a dead link.
 */
test.setTimeout(120_000);

async function home(page: Page) {
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
}

/** The register's side panel for one Individual, with a packet ready to send. */
async function preparePacket(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => window.localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await home(page);
  await page.evaluate(() => (location.hash = "#/consents"));
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator(".cw-name", { hasText: "Ellis Hart" }).click();
  const packets = page.getByRole("region", { name: "Consent packets", exact: true });
  await packets.getByText("Create a packet", { exact: true }).click();
  await packets.getByLabel("Expected signer", { exact: true }).fill("Signer Person");
  await packets.getByLabel("Expiry/review date", { exact: true }).fill("2027-09-12");
  await packets.getByRole("button", { name: "Create draft packet", exact: true }).click();
  await packets.getByRole("button", { name: "Generate packet", exact: true }).click();
  await expect(packets.getByRole("button", { name: "Issue secure link for sharing" })).toBeVisible();
  return packets;
}

/** The same packet on the phone chart: Health, the person, Consents. */
async function openPhoneChart(page: Page) {
  await page.goto("about:blank");
  await page.goto("/");
  await home(page);
  await page.locator(".msh-tile", { hasText: "Health" }).first().click();
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await page.getByRole("button", { name: /Consent register and packets/ }).click();
  await expect(page.getByRole("heading", { name: "Consent packets" })).toBeVisible();
}

async function checkLink(page: Page, scope: Locator, scroller: Locator, reissue: string, shot: string) {
  const box = scope.getByRole("group", { name: "Secure signing link" });
  const shown = box.locator(".candidate-share-url");
  const outcome = box.getByRole("status").last();
  const copy = box.getByRole("button", { name: "Copy signing link" });
  const controls = [copy, box.getByRole("link", { name: "Open email to signer" }), box.getByRole("button", { name: "Hide link" })];
  const link = await shownSigningLink(scope);
  await expectWhole(shown, link);
  // Opening it would mark the packet opened by the signer, so it is not a link.
  await expect(box.locator(`a[href="${link}"]`)).toHaveCount(0);
  await expectFits(page, controls, scroller);

  await copy.click();
  await expect(outcome).toHaveText("Signing link copied.");
  expect(await clipboard(page)).toBe(link);
  await expectFits(page, controls, scroller);
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath(`${shot}-copied.png`) });

  // A new link starts clean: "copied" was about the one it replaced.
  await scope.getByRole("button", { name: reissue }).click();
  await expect(shown).not.toHaveText(link);
  const replacement = await shownSigningLink(scope);
  await expect(outcome).toHaveText("");

  // Copying refused: it says so, and the selection it leaves copies the whole link.
  await blockCopying(page);
  await copy.click();
  await expect(outcome).toContainText("did not allow copying");
  await page.keyboard.press("ControlOrMeta+c");
  expect(await clipboard(page)).toBe(replacement);
  await expectWhole(shown, replacement);
  await expectFits(page, controls, scroller);
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath(`${shot}-refused.png`) });

  // What was pasted opens the packet.
  const signer = await page.context().newPage();
  await signer.goto(await clipboard(page));
  await expect(signer.getByLabel("Printed signer name", { exact: true })).toBeVisible();
  await signer.close();

  await controls[2].click();
  await expect(box).toHaveCount(0);
}

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });

    test("the consent signing link is whole in the register's panel", async ({ page }) => {
      const packets = await preparePacket(page);
      await packets.getByRole("button", { name: "Issue secure link for sharing" }).click();
      await checkLink(page, packets, page.locator(".modal-body"), "Issue a replacement link", `register-${width}`);
    });

    test("the consent signing link is whole on the phone chart", async ({ page }) => {
      await preparePacket(page);
      await openPhoneChart(page);
      await page.getByRole("button", { name: "Issue secure link for sharing" }).click();
      const main = page.locator(".msh-main");
      await checkLink(page, main, main, "Issue secure link for sharing", `phone-chart-${width}`);
    });
  });
}
