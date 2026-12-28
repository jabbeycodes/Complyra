import { test, expect, homePickerShown, reloadWithDemoEdit, type Page } from "./fixtures";

/**
 * A DSP cannot read rights packets, so Rights & consents gives them no Rights
 * verdict (#323, #370). It used to flag every person they support as needing
 * action. With every consent in force the page now says so, about consents
 * only, and fits the phone.
 */
test.setTimeout(90_000);
const SHOTS = process.env.WALKTHROUGH_DIR;

const pastTheEdge = (page: Page, scope: string) =>
  page.evaluate((selector) => {
    const out = [...document.querySelectorAll(`${selector} *`)]
      .filter((el) => !el.closest("thead, caption, .sr-only, .table-scroll") && el.getBoundingClientRect().right > innerWidth + 0.5)
      .map((el) => `${el.tagName}.${el.getAttribute("class") ?? ""} ${el.textContent?.slice(0, 30)}`);
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth > clientWidth) out.push(`page scrolls ${scrollWidth} in ${clientWidth}`);
    return out;
  }, scope);

for (const width of [320, 360, 390]) {
  test(`at ${width}px a DSP reads a verdict on consents and none on Rights`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await page.getByLabel("Provider code").fill("EVERGREEN-MO");
    await page.getByLabel("Username").fill("alex.morgan");
    await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if (await homePickerShown(page)) await page.locator(".msh-content button, main button").first().click();
    // Every required consent in force; the rights packets are left as they are.
    await reloadWithDemoEdit(page, (db) => {
      const sample = db.consents.find((row: { activatedAt: string | null }) => row.activatedAt);
      const types = ["service", "medication", "information", "media", "rights", "photograph", "emergency", "outings", "law_enforcement"];
      db.consentRevocations = [];
      db.consents = db.individuals.flatMap((person: { id: string; agencyId: string }) => types.map((typeId) => ({
        ...sample, id: `${person.id}:${typeId}`, individualId: person.id, agencyId: person.agencyId, typeId, choice: undefined,
        signedOn: "2026-01-05", effectiveOn: "2026-01-05", reviewOn: "2027-06-01", supersedesId: null,
      })));
      db.consentPackets = [];
    });
    await page.evaluate(() => (location.hash = "#/consents"));
    await expect(page.getByRole("heading", { name: "Rights & consents", exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".cw-summary")).toContainText(/[1-9]\d* Individuals? · 0 need action/);
    const empty = page.locator(".cw-empty");
    await expect(empty).toContainText("Every required consent in this view is current.");
    await expect(empty).not.toContainText(/rights packet/i);
    expect(await pastTheEdge(page, ".cw")).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/dsp-rights-empty-${width}.png` });

    const everyone = page.getByRole("button", { name: "Show everyone" });
    expect((await everyone.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await everyone.click();
    const card = page.locator(".cw-row").first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-label="Rights packet"]')).toHaveCount(0);
    await expect.poll(() => pastTheEdge(page, ".cw")).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/dsp-rights-list-${width}.png` });

    await card.locator(".cw-name").click();
    const next = page.locator(".cx-next");
    await expect(next.getByRole("heading")).toHaveText("Required consents are current");
    expect(await pastTheEdge(page, ".cx-next")).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/dsp-rights-panel-${width}.png` });
  });
}
