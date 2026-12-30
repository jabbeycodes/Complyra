import { moveVisitToToday, test, expect, type Locator, type Page } from "./fixtures";

/**
 * T793 follow-up: a form opened from a medication order's row of buttons must
 * not change the shape of the buttons around it. The form was only as wide as
 * its fields, so a button beside it stretched to its height: "Upload script"
 * went from 48px to about 125px tall. The form takes a row of its own.
 */
test.setTimeout(240_000);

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

const order = (page: Page, name: RegExp) =>
  page.locator("article.med-card").filter({ has: page.getByRole("heading", { name }) }).filter({ has: page.locator(".chart-actions") }).first();

type Sizes = Record<string, [number, number]>;

/** The size of each button that sits directly in the order's row. */
const buttonSizes = (card: ReturnType<typeof order>) =>
  card.locator(":scope > .chart-actions").evaluate((row) => {
    const sizes: Record<string, [number, number]> = {};
    for (const el of row.querySelectorAll(":scope > button")) {
      const box = el.getBoundingClientRect();
      sizes[(el.textContent ?? "").trim()] = [Math.round(box.width), Math.round(box.height)];
    }
    return sizes;
  });

/** What is wrong with the open form and the buttons around it; [] when nothing is. */
const faults = (card: ReturnType<typeof order>, before: Sizes) =>
  card.locator(":scope > .chart-actions").evaluate((rowEl, was) => {
    const found: string[] = [];
    const row = rowEl.getBoundingClientRect();
    const form = rowEl.querySelector(":scope > form")!;
    const formBox = form.getBoundingClientRect();
    const outer = [...rowEl.querySelectorAll(":scope > button")];
    const items = [...outer, ...form.querySelectorAll("input, textarea, button")];
    const name = (el: Element) => (el.matches("button") ? el.textContent : el.closest("label")?.textContent)!.trim();
    for (const el of items) {
      const box = el.getBoundingClientRect();
      if (box.left < row.left - 0.5 || box.right > row.right + 0.5) found.push(`${name(el)}: outside the row`);
      if (!el.matches("button")) continue;
      if (box.height < 47.5 || box.height > 60) found.push(`${name(el)}: ${Math.round(box.width)}x${Math.round(box.height)}`);
      const words = document.createRange();
      words.selectNodeContents(el);
      if ([...words.getClientRects()].some((part) => part.left < box.left || part.right > box.right || part.top < box.top || part.bottom > box.bottom)) {
        found.push(`${name(el)}: label runs out of its button`);
      }
    }
    for (const el of outer) {
      const box = el.getBoundingClientRect();
      const [width, height] = was[name(el)] ?? [box.width, box.height];
      if (Math.abs(box.width - width) > 1 || Math.abs(box.height - height) > 1) {
        found.push(`${name(el)} went from ${width}x${height} to ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
      if (box.top < formBox.bottom && box.bottom > formBox.top) found.push(`${name(el)} is beside the form`);
    }
    items.forEach((el, i) => {
      const a = el.getBoundingClientRect();
      for (const other of items.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) found.push(`${name(el)} overlaps ${name(other)}`);
      }
    });
    return found;
  }, before);

for (const [view, widths] of [
  ["mobile", [320, 360, 390, 600, 760, 844]],
  ["desktop", [1024, 1280, 1440, 1920]],
] as const) {
  test(`${view}: a medication order's buttons keep their shape while its forms are open`, async ({ page }) => {
    await openChart(page, view);
    const found: Record<string, string[]> = {};

    async function check(card: ReturnType<typeof order>, opener: RegExp, close: string) {
      const before = await buttonSizes(card);
      await card.getByRole("button", { name: opener }).click();
      await expect(card.locator("form")).toBeVisible();
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const wrong = await faults(card, before);
        if (wrong.length) found[`${opener.source} at ${width}`] = wrong;
      }
      await card.getByRole("button", { name: close }).click();
      await expect(card.locator("form")).toHaveCount(0);
    }

    const active = order(page, /Levetiracetam/);
    await check(active, /^Discontinue$/, "Cancel");
    // The form has the whole row, but its one short field does not grow to fill it.
    await page.setViewportSize({ width: view === "mobile" ? 760 : 1280, height: 900 });
    await active.getByRole("button", { name: "Discontinue" }).click();
    expect((await active.getByLabel("Reason for discontinuing").boundingBox())!.width).toBeLessThan(300);
    await active.getByRole("button", { name: "Cancel" }).click();
    await check(active, /^(Upload|Replace) script$/, "Cancel");

    await page.getByRole("button", { name: "New order" }).click();
    await page.getByLabel("Medication name (required)").fill("Loratadine");
    await page.getByLabel("Dose (required)").fill("10 mg");
    await page.getByLabel("Route (required)").fill("By mouth");
    await page.getByLabel("Schedule", { exact: true }).fill("Daily");
    await page.getByLabel("Prescriber name (required)").fill("Dr. Example");
    await page.getByLabel("Reason for the medication (required)").fill("Seasonal allergies");
    await page.getByRole("button", { name: "Create draft order" }).click();
    const draft = order(page, /Loratadine/);
    await check(draft, /^Upload script$/, "Cancel");
    await check(draft, /^Discard draft$/, "Keep draft");
    await check(draft, /^Activate$/, "Cancel");
    expect(found).toEqual({});

    // The keyboard goes down the page: Upload script, the reason, Confirm, Cancel.
    await active.getByRole("button", { name: "Discontinue" }).click();
    await active.getByRole("button", { name: "Upload script" }).focus();
    await page.keyboard.press("Tab");
    await expect(active.getByLabel("Reason for discontinuing")).toBeFocused();
    for (const next of ["Confirm discontinue", "Cancel"]) {
      await page.keyboard.press("Tab");
      await expect(active.getByRole("button", { name: next })).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(active.getByRole("button", { name: "Discontinue" })).toBeVisible();
  });
}

/**
 * The medication order rule sizes its column to the fields. The other forms
 * that share `.renewal-upload` must not pick that up: they fill their card, and
 * every field fills its column. Returns what is narrower than that.
 */
const narrowed = (form: Locator, columns: number) =>
  form.evaluate((el, expected) => {
    const inner = (box: Element) => {
      const css = getComputedStyle(box);
      return box.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    };
    const found: string[] = [];
    const css = getComputedStyle(el);
    const room = inner(el);
    if (Math.abs(el.getBoundingClientRect().width - inner(el.parentElement!)) > 1) found.push("the form does not fill its card");
    const tracks = css.gridTemplateColumns.split(" ").map(parseFloat);
    if (tracks.length !== expected) found.push(`${tracks.length} columns, not ${expected}`);
    const column = (room - parseFloat(css.columnGap) * (expected - 1)) / expected;
    const fields = [...el.querySelectorAll<HTMLElement>(":scope > label > :is(input, select, textarea):not([type=checkbox])")];
    if (fields.length === 0) found.push("no fields measured");
    for (const field of fields) {
      const width = field.getBoundingClientRect().width;
      if (Math.abs(width - column) > 1) found.push(`${field.parentElement!.textContent!.trim().slice(0, 30)}: ${Math.round(width)}px of ${Math.round(column)}px`);
    }
    return found;
  }, columns);

for (const [view, widths] of [
  ["mobile", [320, 360, 390]],
  ["desktop", [1024, 1280, 1440]],
] as const) {
  const check = async (found: Record<string, string[]>, name: string, form: Locator, columns = 1) => {
    const page = form.page();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await expect(form, name).toBeVisible();
      const wrong = await narrowed(form, columns);
      if (wrong.length) found[`${name} at ${width}`] = wrong;
    }
  };

  test(`${view}: the chart's appointment and document renewal forms keep their full field widths`, async ({ page }) => {
    const found: Record<string, string[]> = {};
    await openChart(page, view);
    const upload = page.locator(".renewal-card form").filter({ has: page.getByLabel("Evidence type") }).first();
    await upload.getByLabel(/This is a new completed exam/).check();
    await check(found, "Document renewal", upload);

    const health = page.locator("#chart-appointments");
    await health.getByRole("tab", { name: "Appointments" }).click();
    await health.getByRole("button", { name: "New appointment" }).click();
    const visit = health.locator("form").filter({ has: page.getByLabel("Date", { exact: true }) });
    await check(found, "New appointment", visit);
    await visit.getByRole("button", { name: "Cancel" }).click();
    await moveVisitToToday(health);
    await health.getByRole("button", { name: "Upload consultation form" }).first().click();
    await check(found, "Consultation upload", health.locator("form").filter({ has: page.getByLabel("Comments") }));
    expect(found).toEqual({});
  });

  test(`${view}: the appointments page's forms keep their full field widths`, async ({ page }) => {
    const found: Record<string, string[]> = {};
    await openChart(page, view);
    await page.goto("/#/appointments");
    const columns = view === "mobile" ? 1 : 2;
    await page.getByRole("button", { name: "Add appointment" }).click();
    const visit = page.locator("form.appointment-form").filter({ has: page.getByLabel("Date", { exact: true }) });
    await check(found, "New appointment", visit, columns);
    await visit.getByRole("button", { name: "Cancel" }).click();
    await moveVisitToToday(page);
    await page.getByRole("button", { name: "Upload consultation form" }).first().click();
    await check(found, "Consultation upload", page.locator("form.appointment-form").filter({ has: page.getByLabel("Comments") }), columns);
    expect(found).toEqual({});
  });
}
