import { jsPDF } from "jspdf";
import { test, expect, type Page } from "./fixtures";
import type { Locator } from "@playwright/test";

/**
 * The forms that open in place on Documents, Extraction review (Edit first and
 * Add item, where a physician order is corrected or added, Reject, and Discard
 * draft) dropped keyboard focus on the page body when they opened and closed,
 * ignored Escape, and had fields under 48px on a computer. They follow the
 * order forms on the chart (medication-order-forms-keyboard.spec.ts).
 */
test.setTimeout(120_000);
const TAP = 48;
type View = "mobile" | "desktop";

async function signIn(page: Page, agency: string, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill(agency);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** The operator turns document reading on, then a PCSP is uploaded and read. */
async function openReview(page: Page, view: View) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await page.locator(".sidebar").getByRole("button", { name: "AI settings", exact: true }).click();
  const agency = page.getByRole("region", { name: "Agency AI extraction" });
  await agency.getByLabel("Agency", { exact: true }).selectOption({ label: "Evergreen Care · EVERGREEN-MO" });
  await agency.getByLabel("Turn on AI extraction for this agency").check();
  await agency.getByLabel(/I confirm the Google Cloud BAA/).check();
  await agency.getByRole("button", { name: "Save agency settings" }).click();
  await expect(agency).toContainText("Confirmed by");
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();

  if (view === "mobile") await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  if (view === "mobile") {
    const home = page.getByRole("heading", { name: /Today at/ });
    const picker = page.getByText("Select your home");
    await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
    if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await expect(home).toBeVisible();
  } else {
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  }
  await page.evaluate(() => { location.hash = "#/documents/upload"; });
  await page.locator(".doc-form label", { hasText: /^Individual/ }).locator("select").selectOption({ label: "Ellis Hart" });
  const pdf = new jsPDF();
  pdf.text(Array.from({ length: 24 }, (_, i) => `Person centered plan line ${i + 1}: supports, outcomes and daily routines.`), 20, 20);
  await page.getByLabel(/^File \(PDF or DOCX/).setInputFiles({ name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")) });
  await page.getByRole("button", { name: /^Upload / }).click();
  await expect(page.getByRole("heading", { name: "Step 1 · Review proposals" })).toBeVisible({ timeout: 30_000 });
}

const proposals = (page: Page) => page.getByRole("region", { name: "Proposed trackable items" });
const button = (within: Locator | Page, name: string) => within.getByRole("button", { name, exact: true });

/** Every control under the finger size; a tick box counts as its whole row. */
const undersized = (form: Locator) =>
  form.evaluate((box, tap) => {
    const small: string[] = [];
    for (const el of box.querySelectorAll<HTMLInputElement>("input, select, textarea, button")) {
      const target = el.type === "checkbox" ? el.closest("label")! : el;
      const { width, height } = target.getBoundingClientRect();
      const name = (el.labels?.[0]?.textContent ?? el.textContent ?? "").trim();
      if (width < tap - 0.5 || height < tap - 0.5) small.push(`${name}: ${Math.round(width)}x${Math.round(height)}`);
    }
    return small;
  }, TAP);

/** Tab goes through every usable control once, in order, and none sits under a bar. */
async function expectTabOrder(page: Page, form: Locator) {
  const usable = "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)";
  const look = () =>
    form.evaluate((box, all) => {
      const el = document.activeElement as HTMLElement;
      const { left, top, width, height } = el.getBoundingClientRect();
      const over = document.elementFromPoint(left + width / 2, top + height / 2);
      return { at: [...box.querySelectorAll(all)].indexOf(el), clear: !!over && (el.contains(over) || over.contains(el)) };
    }, usable);
  const count = await form.locator(usable).count();
  const seen: number[] = [];
  // A date field takes a Tab for each of its parts.
  for (let i = 0; i < count * 6 && seen[seen.length - 1] !== count - 1; i++) {
    if (i > 0) await page.keyboard.press("Tab");
    const { at, clear } = await look();
    if (!clear) await expect.poll(async () => (await look()).clear, { message: `control ${at} is covered` }).toBe(true);
    if (at !== seen[seen.length - 1]) seen.push(at);
  }
  expect(seen).toEqual([...Array(count).keys()]);
}

/** Open from the keyboard, look, Escape; open again, and leave by its button. */
async function expectKeyboardForm(page: Page, opener: Locator, form: Locator, first: Locator, leave: string) {
  await opener.press("Enter");
  await expect(first).toBeFocused();
  expect(await undersized(form)).toEqual([]);
  expect(await form.evaluate((box) => box.scrollWidth - box.clientWidth), "fields stay inside the form").toBeLessThanOrEqual(0);
  await expectTabOrder(page, form);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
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
  test(`${view}: the review's forms take focus, close on Escape, ask first when something is entered, and give focus back`, async ({ page }) => {
    await openReview(page, view);
    const panel = proposals(page);
    const add = panel.getByRole("form", { name: "Add an item" });
    await expectKeyboardForm(page, button(panel, "Add item"), add, add.getByLabel("Kind"), "Cancel");

    // A physician order, added from the keyboard and then corrected.
    await button(panel, "Add item").press("Enter");
    await add.getByLabel("Kind").selectOption("physician_order");
    // A refused save says so in the form and leaves the keyboard there.
    await button(add, "Add item").press("Enter");
    await expect(add.getByRole("alert")).toHaveText("Give the item a title.");
    await expect(button(add, "Add item")).toBeFocused();
    await add.getByLabel("Title").fill("Shower chair");
    await page.keyboard.press("Enter");
    await expect(add).toHaveCount(0);
    await expect(button(panel, "Add item")).toBeFocused();

    const card = panel.locator(".doc-item", { hasText: "Shower chair" }).or(panel.locator(".doc-item", { has: page.getByRole("form") }));
    const edit = panel.getByRole("form", { name: "Edit Shower chair" });
    await expectKeyboardForm(page, button(card, "Edit first"), edit, edit.getByLabel("Title"), "Cancel");
    await button(card, "Edit first").press("Enter");
    await edit.getByLabel("Title").fill("Shower chair with back");
    await page.keyboard.press("Enter");
    await expect(edit).toHaveCount(0);
    await expect(button(panel.locator(".doc-item", { hasText: "Shower chair with back" }), "Edit first")).toBeFocused();

    const reject = page.getByRole("form", { name: "Reject this document" });
    await expectKeyboardForm(page, button(page, "Reject"), reject, reject.getByLabel(/^Rejection reason/), "Cancel");

    // An outcome added to the draft ISP data can be discarded with it.
    const goals = panel.locator(".doc-item-section", { has: page.getByRole("heading", { name: /^ISP goal/ }) });
    await goals.getByRole("button", { name: /^Add (?!all)/ }).first().press("Enter");
    const discard = page.getByRole("form", { name: "Discard the draft ISP data" });
    const reason = discard.getByLabel("Reason");
    await expect(button(page, "Discard draft")).toBeVisible();
    await expectKeyboardForm(page, button(page, "Discard draft"), discard, reason, "Keep draft");
    await button(page, "Discard draft").press("Enter");
    await reason.fill("Opened by mistake");
    await page.keyboard.press("Enter");
    await expect(discard).toHaveCount(0);
    await expect(page.locator("#isp-config-heading")).toBeFocused();

    // Escape asks before it throws away what was entered.
    const opener = button(panel, "Edit first").first();
    const form = panel.getByRole("form");
    await opener.press("Enter");
    const title = form.getByLabel("Title");
    await title.fill("Changed wording");
    await page.keyboard.press("Escape");
    const question = page.getByRole("alertdialog", { name: "Close without saving?" });
    await expect(question).toBeVisible();
    // Polled: a dialog is scaled while it opens.
    await expect.poll(() => undersized(question)).toEqual([]);
    // Escape there means "keep editing": nothing is lost, and typing goes on.
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Changed wording");
    await page.keyboard.press("Escape");
    await button(question, "Close without saving").press("Enter");
    await expect(form).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(panel).not.toContainText("Changed wording");
  });
}

/** Every control in the form, against the inside of the nearest card that holds it. */
const outside = (form: Locator) =>
  form.evaluate((box) =>
    [...box.querySelectorAll("label, input, select, textarea, button")].flatMap((el) => {
      const card = el.closest(".doc-item, .isp-config-task, .panel")!;
      const css = getComputedStyle(card);
      const { left, right } = card.getBoundingClientRect();
      const from = left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
      const to = right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight);
      const at = el.getBoundingClientRect();
      const over = Math.max(from - at.left, at.right - to);
      return over > 0.5 ? [`${el.tagName} ${(el.textContent ?? "").trim().slice(0, 30)}: ${Math.round(over)}px`] : [];
    }),
  );

/** A card that is itself wider than its panel would hide the overflow above. */
const cardsOutside = (page: Page) =>
  page.locator(".doc-review-grid").evaluate((grid) => {
    const edge = grid.parentElement!.closest("main")!.getBoundingClientRect().right;
    return [...grid.querySelectorAll(".panel, .doc-item")].flatMap((el) => {
      const panel = el.parentElement!.closest(".panel");
      const limit = panel ? panel.getBoundingClientRect().right : edge;
      const over = el.getBoundingClientRect().right - limit;
      return over > 0.5 ? [`${el.className}: ${Math.round(over)}px`] : [];
    });
  });

const LAYOUTS: { name: string; view: View; widths: number[]; pick?: boolean }[] = [
  { name: "phone", view: "mobile", widths: [320, 360, 390] },
  { name: "computer", view: "desktop", widths: [1024, 1280, 1440] },
  { name: "Mobile view on a computer", view: "desktop", widths: [1280, 1440], pick: true },
];
for (const { name, view, widths, pick } of LAYOUTS) {
  test(`${name}: every review form stays inside its card`, async ({ page }) => {
    await openReview(page, view);
    if (pick) {
      await page.getByRole("button", { name: /Mobile view/ }).first().click();
      await expect(page.locator(".app-shell.mobile-context")).toBeVisible();
    }
    const panel = proposals(page);
    const goals = panel.locator(".doc-item-section", { has: page.getByRole("heading", { name: /^ISP goal/ }) });
    const add = panel.getByRole("form", { name: "Add an item" });

    // Accepting one goal brings up Discard draft; a second one stays open to edit.
    await button(panel, "Add item").click();
    await add.getByLabel("Kind").selectOption({ label: "ISP goal" });
    await add.getByLabel("Title").fill("Cooks a meal each week");
    await button(add, "Add item").click();
    await expect(add).toHaveCount(0);
    await goals.getByRole("button", { name: /^Add (?!all)/ }).first().click();
    await expect(button(page, "Discard draft")).toBeVisible();
    await button(goals, "Edit first").first().click();
    await button(panel, "Add item").click();
    await button(page, "Reject").click();
    await button(page, "Discard draft").click();
    const forms = {
      "Edit first": goals.getByRole("form"),
      Reject: page.getByRole("form", { name: "Reject this document" }),
      "Discard draft": page.getByRole("form", { name: "Discard the draft ISP data" }),
      "Draft ISP data": page.locator(".isp-config"),
    };

    const problems: string[] = [];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      for (const [form, box] of Object.entries(forms)) {
        await expect(box, form).toBeVisible();
        for (const line of await outside(box)) problems.push(`${width}px ${form}: ${line}`);
      }
      for (const kind of await add.getByLabel("Kind").locator("option").allTextContents()) {
        await add.getByLabel("Kind").selectOption({ label: kind });
        for (const line of await outside(add)) problems.push(`${width}px Add item, ${kind}: ${line}`);
      }
      for (const line of await cardsOutside(page)) problems.push(`${width}px ${line}`);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (sideways > 0) problems.push(`${width}px the page scrolls sideways by ${sideways}px`);
    }
    expect(problems).toEqual([]);
  });
}
