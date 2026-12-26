import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * The forms that open from a button on the medication order cards (New order,
 * Edit, Activate, Discard draft, Upload script, Discontinue, the
 * reconciliation checklist, Add an order, the renewal letter) dropped keyboard
 * focus on the page body when they opened and closed, ignored Escape, and had
 * fields under 48px on a computer. They follow the group rename form: the
 * first field takes focus, Escape closes, and focus goes back to the button.
 */
test.setTimeout(180_000);
const TAP = 48;

async function openChart(page: Page, view: "mobile" | "desktop") {
  await page.setViewportSize(view === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("cameron.price");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  if (view === "mobile") {
    const phoneNav = page.getByRole("navigation", { name: "Mobile" });
    const house = page.getByRole("button", { name: /Cedar House/ }).first();
    await phoneNav.or(house).first().waitFor({ timeout: 30_000 });
    if (await page.getByText("Select your home").isVisible()) await house.click();
    await phoneNav.getByRole("button", { name: "People", exact: true }).click();
  } else {
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
  }
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await expect(page.getByRole("heading", { name: "Medication orders" })).toBeVisible({ timeout: 30_000 });
}

const orders = (page: Page) => page.locator('section[aria-labelledby="med-orders-heading"]');
const reconciliation = (page: Page) => page.locator('section[aria-labelledby="med-recon-heading"]');
const order = (page: Page, name: RegExp) =>
  orders(page).locator("article").filter({ has: page.getByRole("heading", { name }) }).first();
const button = (within: Locator, name: string | RegExp) => within.getByRole("button", { name, exact: true });

async function draftOrder(page: Page) {
  const card = orders(page);
  await button(card, "New order").click();
  await card.getByLabel("Medication name (required)").fill("Loratadine");
  await card.getByLabel("Dose (required)").fill("10 mg");
  await card.getByLabel("Schedule", { exact: true }).fill("Daily");
  await card.getByLabel("Prescriber name (required)").fill("Dr. Example");
  await card.getByLabel("Reason for the medication (required)").fill("Seasonal allergies");
  await button(card, "Create draft order").click();
  return order(page, /Loratadine/);
}

/** Every control under the finger size; a tick box counts as its whole row. */
const undersized = (form: Locator) =>
  form.evaluate((box, tap) => {
    const small: string[] = [];
    for (const el of box.querySelectorAll<HTMLInputElement>("input, select, textarea, button")) {
      const target = el.type === "checkbox" ? el.closest("label")! : el;
      const { width, height } = target.getBoundingClientRect();
      const name = (el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.textContent ?? "").trim();
      if (width < tap - 0.5 || height < tap - 0.5) small.push(`${name}: ${Math.round(width)}x${Math.round(height)}`);
    }
    return small;
  }, TAP);

/** Tab goes through every usable control once, in the order it is written. */
async function expectTabOrder(page: Page, form: Locator) {
  const usable = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)";
  const position = () =>
    form.evaluate((box, all) => [...box.querySelectorAll(all)].indexOf(document.activeElement as Element), usable);
  const count = await form.locator(usable).count();
  const seen = [await position()];
  // A date field takes a Tab for each of its parts.
  for (let i = 0; i < count * 6 && seen[seen.length - 1] !== count - 1; i++) {
    await page.keyboard.press("Tab");
    const now = await position();
    if (now !== seen[seen.length - 1]) seen.push(now);
  }
  expect(seen).toEqual([...Array(count).keys()]);
}

/** The focused field can be seen: no bar or floating nav sits over it. */
const expectUncovered = (field: Locator) =>
  expect
    .poll(() =>
      field.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return top === el || el.contains(top);
      }),
    )
    .toBe(true);

/** Open from the keyboard, look, Escape; open again, and leave by its button. */
async function expectKeyboardForm(page: Page, opener: Locator, form: Locator, first: Locator, leave: string) {
  await opener.press("Enter");
  await expect(first).toBeFocused();
  await expectUncovered(first);
  expect(await undersized(form)).toEqual([]);
  await expectTabOrder(page, form);
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.press("Enter");
  await expect(first).toBeFocused();
  await button(form, leave).press("Enter");
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();
}

for (const view of ["desktop", "mobile"] as const) {
  test(`${view}: medication order forms take focus, close on Escape and give focus back`, async ({ page }) => {
    await openChart(page, view);
    const card = orders(page);
    const topForm = card.locator(":scope > form");
    const name = card.getByLabel("Medication name (required)");
    await expectKeyboardForm(page, button(card, "New order"), topForm, name, "Cancel");

    const draft = await draftOrder(page);
    await expect(button(card, "New order")).toBeFocused();
    await expectKeyboardForm(page, button(draft, "Edit"), topForm, name, "Cancel");
    const form = draft.locator("form");
    const script = form.getByLabel(/^Prescription \(script\)/);
    await expectKeyboardForm(page, button(draft, "Upload script"), form, script, "Cancel");
    await expectKeyboardForm(page, button(draft, "Activate"), form, script, "Cancel");
    await expectKeyboardForm(page, button(draft, "Discard draft"), form, form.getByLabel("Reason (optional)"), "Keep draft");

    const active = order(page, /Levetiracetam/);
    const openForm = active.locator("form");
    await expectKeyboardForm(page, button(active, "Discontinue"), openForm, openForm.getByLabel("Reason for discontinuing"), "Cancel");
    await expectKeyboardForm(page, button(active, /^(Upload|Replace) script$/), openForm, openForm.getByLabel(/^Prescription/), "Cancel");
  });

  test(`${view}: the reconciliation checklist and the physician order forms do the same`, async ({ page }) => {
    await openChart(page, view);
    const card = reconciliation(page);
    expect(await undersized(card.locator("form"))).toEqual([]);
    const checklist = card.getByRole("group", { name: "Reconciliation checklist" });
    const decision = checklist.getByLabel("Decision").first();
    await button(card, "Start reconciliation").press("Enter");
    await expect(decision).toBeFocused();
    await page.keyboard.press("Escape");
    await expectKeyboardForm(page, button(card, "Open checklist"), checklist, decision, "Close checklist");

    const physician = page.locator(".physician-order-lines").first();
    const add = physician.locator("form");
    await expectKeyboardForm(page, button(physician, "Add an order"), add, add.getByLabel("Order type"), "Cancel");
    const letter = physician.getByRole("group", { name: "Renewal letter" });
    await expectKeyboardForm(page, button(physician, "Prepare renewal letter"), letter, letter.locator("select, input").first(), "Cancel");
  });
}

test("after a save, focus goes to the button that opened the form, or to the order when that button is gone", async ({ page }) => {
  await openChart(page, "desktop");
  const draft = await draftOrder(page);
  const file = { name: "script.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") };
  const form = draft.locator("form");

  await button(draft, "Upload script").press("Enter");
  await form.getByLabel(/^Prescription/).setInputFiles(file);
  await button(form, "Save script").press("Enter");
  await expect(button(draft, "Replace script")).toBeFocused();

  await button(draft, "Activate").press("Enter");
  await form.getByLabel(/^Initial count/).fill("30");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(draft.getByRole("heading", { name: /Loratadine/ })).toBeFocused();

  // A refused save keeps the form, and the keyboard is still in it.
  await button(draft, "Discontinue").press("Enter");
  const reason = form.getByLabel("Reason for discontinuing");
  await reason.fill("  ");
  await button(form, "Confirm discontinue").press("Enter");
  await expect(orders(page).getByRole("alert")).toBeVisible();
  await expect(button(form, "Confirm discontinue")).toBeFocused();
  await reason.fill("Course finished");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(draft.getByRole("heading", { name: /Loratadine/ })).toBeFocused();
});

test("saving a physician order, stopping one and signing a reconciliation keep the keyboard on the card", async ({ page }) => {
  await openChart(page, "desktop");
  const physician = page.locator(".physician-order-lines").first();
  const add = physician.locator("form");
  await button(physician, "Add an order").press("Enter");
  await add.getByLabel("Order", { exact: true }).fill("Reacher grabber");
  await page.keyboard.press("Enter");
  await expect(add).toHaveCount(0);
  await expect(button(physician, "Add an order")).toBeFocused();
  const line = physician.getByRole("listitem").filter({ hasText: "Reacher grabber" });
  await button(line, "Discontinue").press("Enter");
  await button(page.getByRole("alertdialog"), "OK").press("Enter");
  await expect(button(line, "Discontinue")).toHaveCount(0);
  await expect(button(physician, "Add an order")).toBeFocused();

  const card = reconciliation(page);
  const checklist = card.getByRole("group", { name: "Reconciliation checklist" });
  await button(card, "Start reconciliation").press("Enter");
  for (const note of await checklist.getByLabel(/^Note/).all()) await note.fill("Checked with the prescriber");
  await button(checklist, "Save decisions").press("Enter");
  await expect(button(checklist, "Save decisions")).toBeEnabled();
  await expect(button(checklist, "Save decisions")).toBeFocused();
  await checklist.getByLabel("Nurse sign-off note").fill("Reviewed");
  await page.keyboard.press("Enter");
  await expect(checklist).toHaveCount(0);
  await expect(card.getByRole("heading", { name: "Medication reconciliation" })).toBeFocused();
});

test("Escape asks before it throws away a long entry", async ({ page }) => {
  await openChart(page, "desktop");
  const card = orders(page);
  const form = card.locator(":scope > form");
  const name = card.getByLabel("Medication name (required)");
  await button(card, "New order").press("Enter");
  await name.fill("Loratadine");
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog", { name: "Close without saving?" });
  await expect(question).toBeVisible();
  // Escape there means "keep editing": nothing is lost, and typing goes on.
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Loratadine");
  await page.keyboard.press("Escape");
  await button(question, "Close without saving").press("Enter");
  await expect(form).toHaveCount(0);
  await expect(button(card, "New order")).toBeFocused();
});
