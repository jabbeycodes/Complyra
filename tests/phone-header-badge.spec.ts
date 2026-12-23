import { test, expect, type Page } from "./fixtures";

// PR #516 retest (2026-12-21) badge-overlap FAIL: on the phone chart and
// Supply forecast screens the header's search control overlapped the bell,
// its "99+" badge and the avatar. This spec opens both screens from the
// phone shell at true phone width (390px and 320px), forces the widest
// badge ("99+"), and checks that search, bell, badge and avatar each sit
// fully inside the bar and never overlap one another.
test.setTimeout(300_000);

const SHOT_DIR = process.env.WALKTHROUGH_DIR ?? "playwright-report/screenshots";

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function toShellHome(page: Page) {
  const picker = page.getByText("Select your home");
  try {
    await picker.waitFor({ timeout: 20_000 });
    await page.getByRole("button", { name: /Cedar House/ }).click();
  } catch {
    // Already in the shell home.
  }
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible({
    timeout: 30_000,
  });
}

async function toDeepLinkedPage(page: Page) {
  await page.getByRole("button", { name: /Appointments/ }).first().click();
  await expect(page.locator(".breadcrumb strong")).toHaveText("Appointments", { timeout: 30_000 });
  await expect(page.locator(".app-shell")).toHaveClass(/mobile-context/);
}

async function drawerTo(page: Page, name: string) {
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
  await expect(page.locator(".breadcrumb strong")).toHaveText(name, { timeout: 30_000 });
}

type Box = { x: number; y: number; width: number; height: number };

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

function inside(inner: Box, outer: Box) {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

async function expectHeaderClear(page: Page, label: string) {
  // The widest badge the bell can carry, whatever the seed's unread count.
  await page.evaluate(() => {
    const bell = document.querySelector(".topbar .notif-bell");
    if (!bell) return;
    let badge = bell.querySelector(".notif-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "notif-badge";
      bell.appendChild(badge);
    }
    badge.textContent = "99+";
    badge.setAttribute("data-chars", "3");
  });
  await page.screenshot({ path: `${SHOT_DIR}/phone-header-${label}.png` });
  const bar = await page.locator(".topbar").boundingBox();
  const search = await page.locator(".topbar .global-search").boundingBox();
  const bell = await page.locator(".topbar .notif-bell").boundingBox();
  const badge = await page.locator(".topbar .notif-badge").boundingBox();
  const avatar = await page.locator(".topbar-actions > .avatar").boundingBox();
  const viewport = page.viewportSize()!;
  // The avatar is hidden on a phone-narrow bar by design; check it only
  // where it shows.
  for (const [name, box] of Object.entries({ search, bell, badge, avatar })) {
    if (name === "avatar" && box === null) continue;
    expect(box, `${label}: ${name} is rendered`).not.toBeNull();
    expect(inside(box!, bar!), `${label}: ${name} sits inside the header bar`).toBe(true);
    expect(box!.x + box!.width, `${label}: ${name} is on screen`).toBeLessThanOrEqual(viewport.width + 0.5);
  }
  expect(overlaps(search!, bell!), `${label}: search clear of the bell`).toBe(false);
  // The badge sits on the glyph's top-right corner and grows outward: it
  // never covers the glyph's upper centre (the "struck-through bell").
  const glyph = await page.locator(".topbar .notif-bell svg").boundingBox();
  expect(glyph, `${label}: bell glyph is rendered`).not.toBeNull();
  const gx = glyph!.x + glyph!.width / 2;
  const gy = glyph!.y + glyph!.height * 0.25; // the bell's dome, where the old badge sat
  const coversCentre = badge!.x <= gx && gx <= badge!.x + badge!.width && badge!.y <= gy && gy <= badge!.y + badge!.height;
  expect(coversCentre, `${label}: badge clear of the bell glyph`).toBe(false);
  expect(overlaps(search!, badge!), `${label}: search clear of the badge`).toBe(false);
  if (avatar) {
    expect(overlaps(search!, avatar), `${label}: search clear of the avatar`).toBe(false);
    expect(overlaps(badge!, avatar), `${label}: badge clear of the avatar`).toBe(false);
    expect(overlaps(bell!, avatar), `${label}: bell clear of the avatar`).toBe(false);
  }
  // Nothing from the page paints over the bell or the badge.
  for (const sel of [".topbar .notif-bell", ".topbar .notif-badge", ".topbar-actions > .avatar"]) {
    const box = await page.locator(sel).boundingBox();
    if (!box) continue;
    const topmost = await page.evaluate(
      ([s, x, y]) => {
        const hit = document.elementFromPoint(x as number, y as number);
        const target = document.querySelector(s as string);
        return Boolean(hit && target && (target === hit || target.contains(hit) || hit.contains(target)));
      },
      [sel, box!.x + box!.width / 2, box!.y + box!.height / 2],
    );
    expect(topmost, `${label}: ${sel} is not covered`).toBe(true);
  }
}

for (const width of [390, 320]) {
  test(`phone header at ${width}px: bell, 99+ badge and avatar clear on Supply forecast and the chart`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "sarah.mitchell");
    await toShellHome(page);
    await toDeepLinkedPage(page);

    await drawerTo(page, "Supply forecast");
    await expectHeaderClear(page, `supply-${width}`);

    await drawerTo(page, "Individuals");
    await page.locator(".people-grid button, .people-grid a, .people-grid [role=button]").first().click();
    await expect(page.locator(".chart-section-nav, .chart-hero, .individual-chart").first()).toBeVisible({
      timeout: 30_000,
    });
    await expectHeaderClear(page, `chart-${width}`);
    // Scrolled, the sticky header must still keep its controls clear.
    await page.evaluate(() => window.scrollTo(0, 900));
    await expectHeaderClear(page, `chart-scrolled-${width}`);
  });
}

// The same FAIL on a desktop-width window in mobile view: the 760px
// column carried the window-sized desktop search, the actions wrapped to a
// second row and the bar's bottom rule ran through bell, badge and avatar.
for (const width of [1024, 1280, 1440]) {
  test(`mobile view on a ${width}px window: header controls stay inside the bar`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.evaluate(() => window.localStorage.setItem("complyrer.viewMode", "mobile"));
    await signIn(page, "sarah.mitchell");
    await toShellHome(page);
    await toDeepLinkedPage(page);
    await drawerTo(page, "Supply forecast");
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(".app-shell")).toHaveClass(/mobile-context/);
    await expectHeaderClear(page, `supply-window-${width}`);
  });
}
