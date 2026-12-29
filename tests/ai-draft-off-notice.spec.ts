import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T782: an agency starts with AI drafting off, and the note form used to show
 * nothing at all in the button's place. The demo starts with drafting on, so
 * this turns it off for the agency the way the operator's switch does.
 */
test.setTimeout(90_000);

const META_KEY = "complyra-v2-meta";

async function signInWithDraftingOff(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0);
  // The demo store has saved itself by now, and goes on saving its own copy for
  // a moment after sign-in (messages, then each reminder sweep). An edit made
  // from this page can be saved over before the reload, leaving drafting on.
  // Make it as the next page starts instead: this one can no longer save, and
  // the app has not read the store yet.
  await page.addInitScript((key) => {
    const meta = JSON.parse(localStorage.getItem(key)!);
    const agencyId = meta.db.agencies.find((a: { agencyCode: string }) => a.agencyCode === "EVERGREEN-MO").id;
    meta.db.agencyAiSettings = [
      { agencyId, aiProcessingEnabled: true, noteDraftingEnabled: false, model: "", serviceAccountVerifiedAt: null, vertexProjectId: null },
    ];
    localStorage.setItem(key, JSON.stringify(meta));
  }, META_KEY);
  await page.reload();
}

for (const width of [320, 390, 1440]) {
  test(`drafting off at ${width}px: the new note says so where the button would be`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await signInWithDraftingOff(page);
    if (width < 700) {
      if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
      await page.getByRole("button", { name: /ISP Data/ }).first().click();
      await page.getByRole("button", { name: /Ellis Hart/ }).click();
      await page.getByRole("button", { name: /2026 ISP — Daily living supports/ }).click();
      await page.getByRole("button", { name: "Create entry" }).click();
    } else {
      await page.getByRole("button", { name: "Individuals", exact: true }).click();
      await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
      await page.getByRole("button", { name: "New shift note" }).click();
    }
    const notice = page.locator(".ai-draft-off");
    await expect(notice).toHaveText(
      "AI drafting is not turned on for your agency. Type the note as usual. An administrator can ask Complyrer to turn it on.",
    );
    await expect(page.getByRole("button", { name: "Draft with AI from your words" })).toHaveCount(0);
    await notice.scrollIntoViewIfNeeded();
    const box = (await notice.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // The note itself is still there to type.
    await page.getByLabel(width < 700 ? /^What the person did/ : "Progress note").fill("She set the table.");
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("drafting-off.png") });
  });
}
