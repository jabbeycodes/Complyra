import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T834 (sim 2026-12-30): a person with a signed Rights packet and a renewal
 * started early read as signed and awaiting a signature at once, over a plain
 * "Record signature". The signed packet is the status; the renewal is named as
 * its own record, on the register and on the phone's own Consents screen.
 */
test.setTimeout(90_000);
const PERSON = "Morgan Pruitt";
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

async function openRegister(page: Page, mode: "mobile" | "desktop") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((to) => window.localStorage.setItem("complyrer.viewMode", to), mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mode === "desktop") await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
  else if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await go(page, "#/consents");
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator(".cw-name", { hasText: PERSON }).click();
  return page.getByRole("region", { name: "Rights packet", exact: true });
}

/** Sign a packet dated `packetOn`, then start the next one. */
async function signThenStartRenewal(page: Page, rights: ReturnType<Page["getByRole"]>, packetOn: string) {
  const start = rights.getByRole("button", { name: /^(Start renewal|Start a new Rights packet)$/ });
  const record = rights.getByRole("button", { name: /^Record (renewal )?signature$/ });
  await expect(start.or(record).first()).toBeVisible();
  if (await start.isVisible()) {
    await start.click();
    await rights.getByLabel("Expected signer").fill("Signer Person");
    await rights.getByRole("button", { name: "Start packet" }).click();
  }
  await record.click();
  await rights.getByLabel("My rights have been reviewed with me by").fill("Reviewer Person");
  await rights.getByLabel("Signer printed name").fill("Signer Person");
  await rights.getByLabel(/^Type the signer/).fill("Signer Person");
  await rights.getByLabel("Witness name").fill("Witness Person");
  await rights.getByLabel(/^Packet date/).fill(packetOn);
  await rights.getByRole("checkbox").check();
  await rights.getByRole("button", { name: "Complete packet" }).click();
  await start.click();
  await rights.getByLabel("Expected signer").fill("Signer Person");
  await rights.getByRole("button", { name: "Start packet" }).click();
  await expect(record).toBeVisible();
}

for (const [mode, width] of [["desktop", 1920], ["mobile", 320], ["mobile", 390]] as const) {
  test(`${mode} ${width}px: a signed packet and its renewal read as one status and one next step`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const rights = await openRegister(page, mode);
    await signThenStartRenewal(page, rights, "2026-09-10");

    // One verdict: the signed packet, still current.
    await expect(rights.locator(".status-badge")).toHaveCount(1);
    await expect(rights.locator(".status-badge")).toContainText("Renews in 363 days");
    await expect(rights.locator("dt", { hasText: "Awaiting" })).toHaveCount(0);
    // The unsigned one is named, dated, and says what still counts.
    const renewal = rights.getByRole("group", { name: "Renewal started, not signed yet" });
    await expect(renewal).toContainText("Started Sep 12, 2026. Waiting for Signer Person to sign. The signed packet above still counts until Sep 10, 2027.");
    for (const name of ["Record renewal signature", "File signed renewal"]) {
      const button = renewal.getByRole("button", { name });
      await expect(button).toBeVisible();
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await expect(rights.getByRole("button", { name: "Record signature", exact: true })).toHaveCount(0);
    const panel = page.getByRole("dialog", { name: PERSON });
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await rights.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/rights-one-status-${mode}-${width}.png` });

    if (mode === "mobile") {
      await page.keyboard.press("Escape");
      await page.getByRole("navigation").getByRole("button", { name: "Home", exact: true }).last().click();
      await page.locator(".msh-tile", { hasText: "Health" }).first().click();
      await page.getByRole("button", { name: new RegExp(PERSON) }).first().click();
      await page.getByRole("button", { name: /Consent register and packets/ }).click();
      const card = page.locator(".msh-row").filter({ hasText: "Packet date" }).first();
      await expect(card).toContainText("Renewal started, not signed yet");
      await expect(card).toContainText("Waiting for Signer Person to sign. The signed packet above still counts until Sep 10, 2027.");
      await expect(card.getByRole("button", { name: "Record renewal signature" })).toBeVisible();
      await expect(card.getByRole("button", { name: "File signed renewal" })).toBeVisible();
      await expect(card.getByRole("button", { name: "Record signature", exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/rights-one-status-phone-screen-${width}.png` });
    }
  });
}

test("a renewal that is due and already started is not asked for again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rights = await openRegister(page, "desktop");
  await signThenStartRenewal(page, rights, "2025-09-20");
  await expect(rights.locator(".status-badge")).toContainText("Due in 8 days");
  const next = page.locator(".cx-next");
  await expect(next).toContainText("Record the Rights packet renewal signature (or file the signed paper copy).");
  await expect(next).not.toContainText("Start the Rights packet renewal.");
});
