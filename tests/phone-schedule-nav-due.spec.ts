import { test, expect, type Page } from "./fixtures";

/**
 * Design audit, 2026-12-23. T747: nothing on Scheduling shows, or can be
 * tapped, around the phone's bottom navigation. T748: overdue work is a count
 * of its own, so the bars for the work still ahead can be compared.
 */
test.setTimeout(120_000);

async function toShellHome(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}

/** Phones sign in to the shell's home; wider windows go to the full page. */
async function toDashboard(page: Page, width: number) {
  if (width <= 640) await toShellHome(page);
  else {
    await page.goto("/");
    await page.getByLabel("Provider code").fill("EVERGREEN-MO");
    await page.getByLabel("Username").fill("sarah.mitchell");
    await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  }
  await page.evaluate(() => (location.hash = "#/dashboard"));
}

/** What the page shows, or a finger would reach, around the bar at each scroll place. */
const underNav = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const found = new Set<string>();
    const end = document.documentElement.scrollHeight - innerHeight;
    for (let y = 0; y <= end + 60; y += 60) {
      window.scrollTo({ top: Math.min(y, end), behavior: "instant" });
      await frame();
      const bar = document.querySelector(".msh-bottomnav, .msh-bottomnav-remnant")!.getBoundingClientRect();
      for (const x of [4, 30, innerWidth / 2, innerWidth - 30, innerWidth - 4])
        for (const at of [bar.top - 4, bar.top + 3, bar.bottom - 3, innerHeight - 2]) {
          const el = document.elementFromPoint(x, Math.min(at, innerHeight - 2));
          if (el && !el.closest(".msh-bottomnav, .msh-bottomnav-dock, .msh-bottomnav-remnant"))
            found.add(`${el.className || el.tagName}: ${(el.textContent ?? "").slice(0, 30)}`);
        }
    }
    return [...found];
  });

for (const [width, height] of [[390, 844], [390, 667], [360, 568], [320, 568]] as const) {
  test(`T747: Scheduling ends above the navigation at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await toShellHome(page);
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ }).click();
    await expect(page.locator(".msh-sched-card").first()).toBeVisible();
    expect(await underNav(page)).toEqual([]);

    // Halfway down, the header still covers the top, and is not see-through.
    const header = await page.evaluate(async () => {
      window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) / 2, behavior: "instant" });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const el = document.querySelector(".msh-header")!;
      const box = el.getBoundingClientRect();
      const inside = [4, innerWidth / 2, innerWidth - 4].flatMap((x) => [box.top + 2, box.bottom - 2].map((y) => [x, y]));
      const [, , , alpha = "1"] = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!;
      return {
        scrolled: scrollY > 0,
        top: Math.round(box.top),
        covers: inside.every(([x, y]) => el.contains(document.elementFromPoint(x, y))),
        alpha: Number(alpha),
      };
    });
    expect(header).toMatchObject({ scrolled: true, top: 0, covers: true });
    expect(header.alpha).toBeGreaterThanOrEqual(0.95);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));

    // The last shift's own buttons come fully clear at the end of the week.
    const dock = (await page.locator(".msh-bottomnav-dock").boundingBox())!;
    const last = page.locator(".msh-day-group").last();
    const box = (await last.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(dock.y);
    const cancel = page.locator(".msh-sched-card").getByRole("button", { name: "Cancel shift" }).last();
    expect(Math.round((await cancel.boundingBox())!.height)).toBeGreaterThanOrEqual(48);
  });
}

for (const width of [320, 390, 1440]) {
  test(`T748: due bars share a scale without the overdue count at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await toDashboard(page, width);
    const card = page.locator("section[aria-labelledby=dash-timeline-title]");
    await expect(card.locator(".dash-due-bar")).toHaveCount(5);
    const rows = await card.locator(".dash-due-bar").evaluateAll((els) =>
      els.map((el) => ({
        count: Number(el.querySelector("strong")!.textContent),
        fill: el.querySelector(".dash-due-fill")?.getBoundingClientRect().width ?? 0,
        track: el.querySelector(".dash-due-track")!.getBoundingClientRect().width,
        height: Math.round(el.getBoundingClientRect().height),
      })),
    );
    const max = Math.max(...rows.map((r) => r.count));
    expect(max).toBeGreaterThan(0);
    for (const row of rows) {
      expect(Math.abs(row.fill - (row.track * row.count) / max)).toBeLessThanOrEqual(4);
      expect(row.height).toBeGreaterThanOrEqual(48);
    }
    // The overdue count opens the overdue list and nothing else.
    const alert = card.getByRole("button", { name: /overdue or missing now/ });
    await alert.click();
    await expect(page.locator("#dash-overdue button.dash-row").first()).toBeVisible();
    await expect(card.locator(".dash-due-bar")).toHaveCount(0);
  });
}

// The right scale is no use on a bar too short to read. On a phone the labels
// took the width first: 26px was left for due dates, and none for work by type.
// At 1100px the cards sit two across, each as narrow as a phone's.
for (const [width, height] of [[320, 568], [390, 844], [1100, 1000]] as const) {
  test(`T748: dashboard bars have room to be compared at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await toDashboard(page, width);
    for (const kind of ["due", "type"]) {
      const card = page.locator(".dash-chart", { has: page.locator(`.dash-${kind}-bar`) });
      await expect(card).toBeVisible({ timeout: 30_000 });
      const rows = await card.locator(`.dash-${kind}-bar`).evaluateAll((els, name) => {
        const section = els[0].closest("section")!;
        const box = section.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(section).paddingRight);
        return els.map((el) => {
          const row = el.getBoundingClientRect();
          return {
            count: Number(el.querySelector("strong")!.textContent),
            fill: el.querySelector(`.dash-${name}-fill`)?.getBoundingClientRect().width ?? 0,
            track: el.querySelector(`.dash-${name}-track`)!.getBoundingClientRect().width,
            card: box.width,
            spill: Math.max(0, Math.round(row.right - (box.right - pad))),
            height: Math.round(row.height),
          };
        });
      }, kind);
      const max = Math.max(...rows.map((r) => r.count));
      expect(max).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.track, `${kind}: track`).toBeGreaterThanOrEqual(row.card / 2);
        expect(Math.abs(row.fill - (row.track * row.count) / max), `${kind}: true to its count`).toBeLessThanOrEqual(4);
        expect(row.spill, `${kind}: inside its card`).toBe(0);
        expect(row.height, `${kind}: tap height`).toBeGreaterThanOrEqual(48);
      }
    }
  });
}
