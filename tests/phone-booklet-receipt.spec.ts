import { readFile } from "node:fs/promises";
import { test, expect, homePickerShown, type Page } from "./fixtures";
import { shownSigningLink } from "./one-time-link";

/**
 * A packet signed through the secure link files without the Individual's
 * Rights booklet receipt. It says so, and a manager attaches the signed page
 * and records the receipt from the same register, on a phone as well as a
 * desktop. The packet then says the receipt was added after filing.
 */
test.setTimeout(120_000);
const TAP = 48;
const receiptPage = { name: "Booklet receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 signed booklet receipt") };

async function openPacket(page: Page) {
  await page.evaluate(() => (location.hash = "#/consents"));
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator(".cw-name").first().click();
  return page.getByRole("dialog").getByRole("region", { name: "Consent packets", exact: true });
}

for (const width of [320, 360, 390, 1280]) {
  test(`at ${width}px a link-signed packet shows its missing booklet receipt until it is recorded`, async ({ page }) => {
    const desktop = width > 1000;
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((to) => window.localStorage.setItem("complyrer.viewMode", to), desktop ? "desktop" : "mobile");
    await page.goto("/");
    await page.getByLabel("Provider code").fill("EVERGREEN-MO");
    await page.getByLabel("Username").fill("james.wilson");
    await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if (desktop) await expect(page.locator(".app-shell")).toBeVisible({ timeout: 30_000 });
    else if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();

    let packets = await openPacket(page);
    await packets.getByText("Create a packet", { exact: true }).click();
    await packets.getByLabel("Expected signer", { exact: true }).fill("Signer Person");
    await packets.getByLabel("Expiry/review date", { exact: true }).fill("2027-09-12");
    await packets.getByRole("button", { name: "Create draft packet", exact: true }).click();
    await packets.getByRole("button", { name: "Generate packet", exact: true }).click();
    await packets.getByRole("button", { name: "Issue secure link for sharing", exact: true }).click();
    await page.goto(await shownSigningLink(packets));
    const choices = page.getByRole("combobox", { name: "Recorded choice", exact: true });
    await expect(choices.first()).toBeVisible();
    for (let i = 0; i < (await choices.count()); i++) await choices.nth(i).selectOption(i === 8 ? "group" : "yes");
    await page.getByLabel("Printed signer name", { exact: true }).fill("Signer Person");
    await page.getByRole("combobox", { name: "Legal authority", exact: true }).selectOption("Guardian");
    await page.getByLabel("Type your signature", { exact: true }).fill("Signer Person");
    await page.getByLabel("Witness name", { exact: true }).fill("Witness Person");
    await page.getByRole("checkbox", { name: /I reviewed every section/ }).check();
    await page.getByRole("button", { name: "Sign and submit packet", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Signed and filed", exact: true })).toBeVisible();

    await page.goto("/");
    if (!desktop && (await homePickerShown(page))) await page.getByRole("button", { name: /Willow House/ }).first().click();
    packets = await openPacket(page);
    await expect(packets.getByText(/Rights booklet receipt pending/)).toBeVisible();
    const requests = page.locator(".cw-row").first().locator('td[data-label="Signature requests"]');
    await expect(requests).toHaveText("1 booklet receipt to record");
    if (process.env.SHOTS) await packets.screenshot({ path: `${process.env.SHOTS}/pending-${width}.png` });

    if (!desktop) {
      // The phone chart says the same thing, and says where to fix it.
      const person = (await page.locator(".cw-name").first().innerText()).trim();
      await page.goto("about:blank");
      await page.goto("/");
      if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
      await page.locator(".msh-tile", { hasText: "Health" }).first().click();
      await page.getByRole("button", { name: new RegExp(person) }).first().click();
      await page.getByRole("button", { name: /Consent register and packets/ }).click();
      const note = page.locator(".msh-row.static").filter({ hasText: "Booklet receipt pending" });
      await expect(note.getByText(/A manager records it on the packet in Rights & consents\./)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.SHOTS) await note.screenshot({ path: `${process.env.SHOTS}/chart-${width}.png` });
      await page.goto("about:blank");
      await page.goto("/");
      if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
      packets = await openPacket(page);
    }

    await packets.getByRole("button", { name: "Record booklet receipt", exact: true }).click();
    const form = packets.locator("form").filter({ hasText: "Record the Rights booklet receipt" });
    // No page, no receipt: the record needs the signed copy behind it.
    const record = form.getByRole("button", { name: "Record receipt", exact: true });
    await expect(record).toBeDisabled();
    await form.getByLabel(/^Signed receipt page/).setInputFiles(receiptPage);
    await expect(record).toBeEnabled();
    await form.getByLabel("Did the Individual sign?").selectOption("unable");
    await form.getByLabel("Reason unable to sign").fill("Physical limitation");
    await form.getByLabel("Witness name").fill("Witness Person");
    await form.getByLabel("Rights reviewed by").fill("Staff Person");
    await form.getByRole("checkbox").check();

    // Nothing in the form passes its edge, scrolls sideways or is hard to tap.
    const problems = await form.evaluate((el, tap) => {
      const right = el.getBoundingClientRect().right + 0.5;
      const out = [...el.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > right).map((n) => `${n.tagName} past the edge`);
      if (document.documentElement.scrollWidth > innerWidth) out.push("page scrolls sideways");
      for (const n of el.querySelectorAll("button, select, input:not([type=checkbox]), label:has([type=checkbox])")) {
        const { height } = n.getBoundingClientRect();
        if (height < tap) out.push(`${n.tagName} ${n.textContent?.slice(0, 20)} is ${height}px tall`);
      }
      return out;
    }, desktop ? 0 : TAP);
    if (process.env.SHOTS) await form.screenshot({ path: `${process.env.SHOTS}/form-${width}.png` });
    expect(problems).toEqual([]);

    await record.click();
    await expect(form).toHaveCount(0);
    await expect(packets.getByText(/Rights booklet receipt pending/)).toHaveCount(0);
    await expect(packets.getByRole("button", { name: "Record booklet receipt", exact: true })).toHaveCount(0);
    await expect(packets.getByText(/Physical limitation/)).toBeVisible();
    await expect(requests).toHaveText("None open");
    await expect(packets.getByText("Signed through the secure link · booklet receipt added after filing", { exact: true })).toBeVisible();
    await expect(packets.getByText(/^Added after filing by James Wilson on .+ C[SD]T\. .*Signed page on file: Booklet receipt\.pdf\.$/)).toBeVisible();
    const keep = packets.getByRole("button", { name: "Download signed booklet receipt", exact: true });
    const [download] = await Promise.all([page.waitForEvent("download"), keep.click()]);
    expect(download.suggestedFilename()).toBe("Booklet receipt.pdf");
    expect(await readFile(await download.path())).toEqual(receiptPage.buffer);
    expect(await packets.evaluate((el) => [...el.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > innerWidth + 0.5).length)).toBe(0);
    if (process.env.SHOTS) await packets.screenshot({ path: `${process.env.SHOTS}/recorded-${width}.png` });

    if (!desktop) {
      // The phone chart shows the same thing and opens the same page.
      const person = (await page.locator(".cw-name").first().innerText()).trim();
      await page.goto("about:blank");
      await page.goto("/");
      if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
      await page.locator(".msh-tile", { hasText: "Health" }).first().click();
      await page.getByRole("button", { name: new RegExp(person) }).first().click();
      await page.getByRole("button", { name: /Consent register and packets/ }).click();
      const row = page.locator(".msh-row.static").filter({ hasText: "Added after filing" });
      await expect(row).toBeVisible();
      const open = row.getByRole("button", { name: "Download signed booklet receipt", exact: true });
      expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.SHOTS) await row.screenshot({ path: `${process.env.SHOTS}/chart-recorded-${width}.png` });
    }
  });
}
