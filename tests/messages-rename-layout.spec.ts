import { test, expect, type Page } from "./fixtures";

/**
 * T793: opening "Rename group" must not change the shape of "Hide
 * conversation". The form was capped at 480px, so on a row wide enough for
 * both, the button moved up beside it and stretched to its height: a circle
 * about 180px tall. The form keeps a row of its own at every width.
 */
test.setTimeout(180_000);

async function openGroup(page: Page, view: "mobile" | "desktop") {
  await page.setViewportSize(view === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (view === "mobile") {
    await page.getByRole("button", { name: /Cedar House/ }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: /Messages/ }).first().click();
    await page.getByRole("button", { name: "New conversation" }).click();
    const people = page.locator(".msh-list .msh-row");
    await people.nth(0).click();
    await people.nth(1).click();
  } else {
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("button", { name: /^Messages/ }).click();
    await page.getByRole("button", { name: "New conversation" }).first().click();
    const people = page.locator(".message-new-form").getByRole("checkbox");
    await people.nth(0).check();
    await people.nth(1).check();
  }
  await page.getByLabel("Group name (optional)").fill("Weekend team");
  await page.getByLabel(/^(First message|Message)$/).first().fill("Who is on Saturday?");
  await page.getByRole("button", { name: /^(Start conversation|Send message|Send)$/ }).first().click();
  await expect(page.getByRole("button", { name: "Rename group" })).toBeVisible();
}

const hide = (page: Page) => page.getByRole("button", { name: "Hide conversation" });

/** What is wrong with the open form and the button after it; [] when nothing is. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const form = document.querySelector("form.message-rename")!;
    const row = form.parentElement!.getBoundingClientRect();
    const hideButton = [...form.parentElement!.children].find((el) => /Hide conversation/.test(el.textContent ?? ""))!;
    const leaveButton = [...form.parentElement!.children].find((el) => /Leave group/.test(el.textContent ?? ""))!;
    const items = [...form.querySelectorAll("input, p, button"), leaveButton, hideButton];
    const name = (el: Element) => (el.matches("input") ? "Group name" : (el.textContent ?? "").trim());
    for (const el of items) {
      const box = el.getBoundingClientRect();
      if (box.left < row.left - 0.5 || box.right > row.right + 0.5) found.push(`${name(el)}: outside the row`);
      if (!el.matches("button")) continue;
      if (box.height < 47.5 || box.height > 60) found.push(`${name(el)}: ${Math.round(box.width)}x${Math.round(box.height)}`);
      const words = document.createRange();
      words.selectNodeContents(el);
      for (const part of words.getClientRects()) {
        if (part.left < box.left || part.right > box.right || part.top < box.top || part.bottom > box.bottom) {
          found.push(`${name(el)}: label runs out of its button`);
          break;
        }
      }
    }
    if (form.querySelector("input")!.getBoundingClientRect().height < 47.5) found.push("Group name: under 48px tall");
    items.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      for (const other of items.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) found.push(`${name(el)} overlaps ${name(other)}`);
      }
    });
    if (hideButton.getBoundingClientRect().top < form.getBoundingClientRect().bottom) found.push("Hide conversation is beside the form, not after it");
    return found;
  });

for (const [view, widths] of [
  ["mobile", [320, 360, 390, 430, 600, 700, 760, 844]],
  ["desktop", [1024, 1280, 1440, 1920]],
] as const) {
  test(`T793 ${view}: Hide conversation keeps its shape while a group is renamed`, async ({ page }) => {
    await openGroup(page, view);
    const found: Record<number, unknown> = {};
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const before = (await hide(page).boundingBox())!;
      await page.getByRole("button", { name: "Rename group" }).click();
      await expect(page.getByRole("textbox", { name: "Group name" })).toBeFocused();
      const wrong = await faults(page);
      const after = (await hide(page).boundingBox())!;
      if (Math.abs(after.width - before.width) > 1 || Math.abs(after.height - before.height) > 1) {
        wrong.push(`Hide conversation went from ${Math.round(before.width)}x${Math.round(before.height)} to ${Math.round(after.width)}x${Math.round(after.height)}`);
      }
      if (wrong.length) found[width] = wrong;
      await page.screenshot({ path: `test-results/t793-${view}-${width}.png` });
      await page.getByRole("button", { name: "Cancel" }).click();
    }
    expect(found).toEqual({});

    // The keyboard goes down the page: name, Save, Cancel, Leave, then Hide.
    // Escape in the form goes back.
    const rename = page.getByRole("button", { name: "Rename group" });
    await expect(rename).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Group name" })).toBeFocused();
    for (const next of ["Save name", "Cancel", "Leave group", "Hide conversation"]) {
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: next })).toBeFocused();
    }
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(rename).toBeFocused();
  });
}
