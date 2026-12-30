import { moveVisitToToday, test, expect, type Locator, type Page } from "./fixtures";

/**
 * Follow-up to #627: the chart, appointment and medication forms that share
 * `.renewal-upload`. At 320px the PRN dose fields pushed every form in their
 * card 14px past its edge; on a computer the consultation form's file picker
 * ran over the Comments field, and fields, pickers and tick rows were under
 * 48px. The chart's reminder ticks were stretched and broke their labels word by
 * word. Each form is opened and measured at every width.
 */
test.setTimeout(240_000);
const LAYOUTS = [
  { name: "phone", mode: "mobile", widths: [320, 360, 390] },
  { name: "computer", mode: "desktop", widths: [1024, 1280, 1440] },
  { name: "Mobile view on a computer", mode: "mobile", widths: [1280] },
] as const;
type Layout = (typeof LAYOUTS)[number];
const ELLIS = "/#/plans/00000000-0000-4000-8000-000000000101";

async function signIn(page: Page, layout: Layout, username: string, path: string) {
  await page.setViewportSize({ width: layout.widths[layout.widths.length - 1], height: 900 });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), layout.mode);
  await page.goto(path);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const house = page.getByRole("button", { name: /Cedar House/ }).first();
  await page.locator("main h1, .topbar").or(page.getByText("Select your home")).first().waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  if (await page.getByText("Select your home").isVisible()) await house.click();
  await page.goto(path);
}

/** What is wrong with one open form, at the width the page has now. */
const faults = (form: Locator) =>
  form.evaluate((box) => {
    const found: string[] = [];
    const card = box.parentElement!.closest("article, .chart-widget, .panel, main")!;
    const css = getComputedStyle(card);
    const edge = card.getBoundingClientRect();
    const from = edge.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
    const to = Math.min(edge.right - parseFloat(css.borderRightWidth) - parseFloat(css.paddingRight), innerWidth);
    const name = (el: Element) => (el.closest("label") ?? el).textContent!.trim().slice(0, 40) || el.tagName;
    const fields = [...box.querySelectorAll<HTMLInputElement>("input, select, textarea, button")];
    for (const el of [box, ...box.querySelectorAll("label, p, fieldset"), ...fields]) {
      const at = el.getBoundingClientRect();
      const over = Math.max(from - at.left, at.right - to);
      if (over > 0.5) found.push(`${name(el)}: ${el.tagName} ${Math.round(over)}px outside the card`);
    }
    for (const el of fields) {
      const row = /checkbox|radio/.test(el.type) ? el.closest("label")! : el;
      const at = row.getBoundingClientRect();
      if (at.width < 47.5 || at.height < 47.5) found.push(`${name(el)}: ${Math.round(at.width)}x${Math.round(at.height)}`);
    }
    // (The pinned Save row passes over the fields on purpose.)
    const still = fields.filter((el) => !el.closest(".clear-of-nav"));
    still.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      for (const other of still.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5)
          found.push(`${name(el)} overlaps ${name(other)}`);
      }
    });
    // Whole words: none broken over two lines or cut by its own box.
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode as Text;
      const holder = node.parentElement!;
      if (holder.closest("select, textarea")) continue;
      const limit = holder.getBoundingClientRect();
      for (const word of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const parts = [...range.getClientRects()].filter((part) => part.width > 0);
        if (new Set(parts.map((part) => Math.round(part.top))).size > 1 && !/[-/—]/.test(word[0])) found.push(`"${word[0]}" is broken`);
        if (parts.some((part) => part.right > limit.right + 1 || part.left < limit.left - 1)) found.push(`"${word[0]}" is cut`);
      }
    }
    return found;
  });

/**
 * Brought to the middle of the screen, the button is what a finger would hit.
 * (To the middle: the top bar stays put while the page scrolls under it.)
 * The pinned Save row takes taps only once its card has scrolled in, which the
 * browser works out a few frames after the scroll, so this waits for it. The
 * page does not move again: a button that stays covered fails.
 */
async function reachable(button: Locator) {
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const hit = () =>
    button.evaluate((el) => {
      const at = el.getBoundingClientRect();
      const top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
      return !!top && el.contains(top);
    });
  return expect.poll(hit, { timeout: 1_000 }).toBe(true).then(() => true, () => false);
}

/** Every button in the form can be brought into view with nothing over it. */
async function covered(form: Locator) {
  const found: string[] = [];
  for (const button of await form.getByRole("button").all())
    if (!(await reachable(button))) found.push(`${await button.innerText()}: something is over it`);
  return found;
}

function measurer(page: Page, layout: Layout) {
  const problems: string[] = [];
  const measure = async (name: string, form: Locator) => {
    for (const width of layout.widths) {
      await page.setViewportSize({ width, height: 900 });
      await expect(form, name).toBeVisible();
      for (const line of [...(await faults(form)), ...(await covered(form))]) problems.push(`${width}px ${name}: ${line}`);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (sideways > 0) problems.push(`${width}px ${name}: the page scrolls sideways by ${sideways}px`);
    }
  };
  return { problems, measure };
}
const button = (within: Page | Locator, name: string | RegExp) => within.getByRole("button", { name, exact: true });
const withLabel = (within: Page | Locator, page: Page, label: string) =>
  within.locator("form.renewal-upload").filter({ has: page.getByText(label) });
/** The allergy, visit and consultation forms share one class, so each is found by its own title. */
const titled = (within: Page | Locator, page: Page, title: string) =>
  within.locator("form.appointment-form").filter({ has: page.getByText(title, { exact: true }) });

for (const layout of LAYOUTS) {
  test(`${layout.name}: the chart's medication forms stay inside their cards`, async ({ page }) => {
    await signIn(page, layout, "cameron.price", ELLIS);
    const { problems, measure } = measurer(page, layout);

    // The board: the PRN card holds the widest neighbours.
    const prn = page.locator("#chart-meds article").filter({ has: page.getByRole("heading", { name: "Lorazepam" }) });
    const count = withLabel(prn, page, "Pills remaining");
    await count.getByLabel("Pills remaining").fill("3");
    await expect(count.getByLabel(/Count variance/)).toBeVisible();
    await measure("Delivery count", count);
    await button(prn, "Take off the controlled count").click();
    await measure("Take off the count", withLabel(prn, page, "Why does it no longer need a count?"));
    for (const [i, form] of (await prn.locator(".stack > form").all()).entries()) await measure(`PRN form ${i + 1}`, form);

    const orders = page.locator('section[aria-labelledby="med-orders-heading"]');
    const order = (name: RegExp) => orders.locator("article").filter({ has: page.getByRole("heading", { name }) }).first();
    const active = order(/Levetiracetam/);
    await button(active, "Discontinue").click();
    await measure("Discontinue", active.locator("form"));
    await button(active, "Cancel").click();
    await button(active, /^(Upload|Replace) script$/).click();
    await measure("Upload script", active.locator("form"));
    await button(active, "Cancel").click();

    await button(orders, "New order").click();
    const entry = orders.getByRole("form", { name: "New medication order" });
    await measure("New order", entry);
    await entry.getByLabel("Medication name (required)").fill("Loratadine");
    await entry.getByLabel("Dose (required)").fill("10 mg");
    await entry.getByLabel("Schedule", { exact: true }).fill("Daily");
    await entry.getByLabel("Prescriber name (required)").fill("Dr. Example");
    await entry.getByLabel("Reason for the medication (required)").fill("Seasonal allergies");
    await button(entry, "Create draft order").click();
    const draft = order(/Loratadine/);
    await button(draft, "Activate").click();
    await measure("Activate", draft.locator("form"));
    await button(draft, "Cancel").click();
    await button(draft, "Discard draft").click();
    await measure("Discard draft order", draft.locator("form"));

    const recon = page.locator('section[aria-labelledby="med-recon-heading"]');
    await measure("Start reconciliation", recon.locator("form.renewal-upload"));
    await button(recon, "Start reconciliation").click();
    await measure("Reconciliation checklist", recon.getByRole("group", { name: "Reconciliation checklist" }));
    expect(problems).toEqual([]);
  });

  test(`${layout.name}: the chart's renewal, delegation, allergy, visit and ISP forms stay inside their cards`, async ({ page }) => {
    await signIn(page, layout, "sarah.mitchell", ELLIS);
    const { problems, measure } = measurer(page, layout);

    const renewal = withLabel(page, page, "Evidence type").first();
    await renewal.getByLabel(/This is a new completed exam/).check();
    await measure("Renewal upload", renewal);

    await button(page, "Turn delegation on").first().click();
    await button(page, "Turn delegation off").first().click();
    const stops = withLabel(page, page, "Discontinuation order title");
    await expect(stops).toHaveCount(2);
    await measure("Stop a delegation (care plans)", stops.first());
    await measure("Stop a delegation (documents)", stops.last());

    await button(page, "Edit allergies").click();
    await measure("Edit allergies", page.getByRole("form", { name: "Edit allergies" }));

    const health = page.locator("#chart-appointments");
    await health.getByRole("tab", { name: "Appointments" }).click();
    // The Overview panel, with the allergy form still open in it, stays on the
    // page until its buttons' hover fade ends. Measure the settled chart.
    await expect(health.locator("#health-panel-overview")).toHaveCount(0);
    await button(health, "New appointment").click();
    await measure("Chart appointment", titled(health, page, "New appointment"));
    await button(health, "Cancel").click();
    await moveVisitToToday(health);
    await button(health, "Upload consultation form").first().click();
    await measure("Chart consultation upload", titled(health, page, "After the visit"));

    await button(page, "New ISP program").click();
    const program = page.locator("form").filter({ has: page.getByRole("heading", { name: "New ISP program" }) });
    await program.getByLabel("Program name").fill("Layout check");
    const dates = program.locator('input[type="date"]');
    await dates.first().fill("2026-09-01");
    await dates.last().fill("2027-08-31");
    await button(program, "Create draft program").click();
    await button(page, "Discard draft").click();
    await measure("Discard draft ISP program", page.getByRole("form", { name: "Discard the draft ISP program" }));
    expect(problems).toEqual([]);
  });

  test(`${layout.name}: the appointment and supply pages' forms stay inside their cards`, async ({ page }) => {
    await signIn(page, layout, "cameron.price", "/#/appointments");
    const { problems, measure } = measurer(page, layout);
    await button(page, "Add appointment").click();
    const visit = titled(page, page, "New appointment");
    await measure("New appointment", visit);
    await button(visit, "Cancel").click();
    await moveVisitToToday(page);
    await button(page, "Upload consultation form").first().click();
    await measure("Consultation upload", titled(page, page, "After the visit"));

    await page.goto("/#/supply-forecast");
    const med = page.locator("article.med-card").filter({ has: page.getByRole("heading", { name: "Lorazepam" }) }).first();
    await button(med, "Record count or delivery").click();
    await med.getByLabel("Pills remaining").fill("3");
    await measure("Supply count", withLabel(med, page, "Pills remaining"));
    await button(med, "Threshold & correction").click();
    await measure("Reorder threshold", withLabel(med, page, "Save threshold"));
    await measure("Count correction", withLabel(med, page, "Correct count by"));
    await button(med, "Log dose exception").click();
    await measure("Dose exception", withLabel(med, page, "What happened"));
    expect(problems).toEqual([]);
  });
}
