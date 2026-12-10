import { test, expect, type Page } from "./fixtures";

const TABS = [
  "Overview",
  "Individuals",
  "QA Review",
  "Checklists",
  "Training & Readiness",
  "Medications",
  "Mileage",
  "Shift notes",
  "Staff",
] as const;

function shotPath(name: string) {
  return `${process.env.WALKTHROUGH_DIR || "/opt/cursor/artifacts/screenshots"}/${name}`;
}

async function signIn(page: Page) {
  // These specs drive the desktop layout, including at phone width
  // (mid-test resizes included). Since PR #134 a phone sign-in lands
  // in the mobile shell and a mid-session narrow resize swaps to it;
  // the desktop layout is what a user gets after picking "Desktop
  // view" once — the pick persists (the app reads complyrer.viewMode
  // at boot), so seed it before the app loads.
  await page.addInitScript(() => {
    localStorage.setItem("complyrer.viewMode", "desktop");
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function closeMobileNav(page: Page) {
  // Only click the close button when the drawer is actually open:
  // at desktop widths .sidebar-close is display:none with an empty
  // box at the sidebar's top-left, and a force click there lands on
  // the brand button and navigates to Overview (the pattern the
  // mobile / page-edge-spacing helpers already guard against).
  const open = page.locator(".sidebar.mobile-open");
  if (await open.count()) {
    await page.locator(".sidebar-close").click();
  }
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const el = document.querySelector(".sidebar");
        if (!el) return true;
        return el.getBoundingClientRect().right <= 4;
      }),
    )
    .toBe(true);
}

async function openSiteDetail(page: Page) {
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page.locator(".sidebar").getByRole("button", { name: "Sites & programs", exact: true }).click();
  const open = page.locator(".sidebar.mobile-open");
  if (await open.isVisible()) await closeMobileNav(page);
  await page.locator(".site-grid .location-card").first().click();
  await expect(page.locator(".site-hero")).toBeVisible();
}

async function panelMetrics(page: Page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".page-shell") as HTMLElement | null;
    const panel = document.querySelector(".site-detail-panel") as HTMLElement | null;
    const tabstrip = document.querySelector(".site-detail-tabs") as HTMLElement | null;
    const people = (document.body.innerText.match(/\bPeople\b/g) || []).length;
    return {
      shellOverflow: shell ? shell.scrollWidth - shell.clientWidth : 0,
      panelOverflow: panel ? panel.scrollWidth - panel.clientWidth : 0,
      bodyOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tabWrap: tabstrip ? getComputedStyle(tabstrip).flexWrap : "",
      lastTab: tabstrip?.querySelectorAll("[role='tab']").item(tabstrip.querySelectorAll("[role='tab']").length - 1)?.textContent?.trim() ?? "",
      peopleHits: people,
      panelText: (panel?.innerText || "").slice(0, 400),
    };
  });
}

test("every site-detail tab at 1280 and 390: overflow, Staff last, no People", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const report: Array<Record<string, unknown>> = [];

  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await openSiteDetail(page);
  await expect(page.locator(".site-detail-tabs [role='tab']").last()).toHaveText(/Staff/);

  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (width === 390) {
      await page.addStyleTag({
        content: ".sidebar,.mobile-backdrop{transition:none!important}",
      });
      await page.locator(".site-detail-tabstrip").scrollIntoViewIfNeeded();
    }

    for (const label of TABS) {
      const tab = page.getByRole("tab", { name: label, exact: true });
      await tab.scrollIntoViewIfNeeded();
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".site-detail-panel")).toBeVisible();
      await page.locator(".muted").filter({ hasText: "Loading" }).waitFor({ state: "hidden", timeout: 8_000 }).catch(() => undefined);
      if (label === "Overview") {
        await expect(page.locator(".site-detail-panel")).toContainText("Needs attention");
        await expect(page.locator(".site-detail-panel")).not.toContainText("Projects this home");
      }
      if (label === "Checklists") {
        // Issue #94: Drills FIRST — visible to everyone, rebuilt around the
        // annual Emergency Drills Schedule.
        const drillsSection = page.locator(".site-drills");
        await expect(drillsSection).toBeVisible();
        await expect(
          drillsSection.getByRole("heading", { name: "Emergency drills" }),
        ).toBeVisible();
        await expect(drillsSection).toContainText("by the 7th of each month");
        await expect(drillsSection.locator(".dsv-month")).toHaveCount(12);
        // Each drill row is an accessible collapsible control.
        const firstRow = drillsSection.locator(".dsv-drill-toggle").first();
        await expect(firstRow).toHaveAttribute("aria-expanded", "false");
        await firstRow.click();
        await expect(firstRow).toHaveAttribute("aria-expanded", "true");
        // Month filter narrows to one month and back.
        const monthFilter = page.getByRole("combobox", {
          name: "Drills month filter",
        });
        await monthFilter.selectOption("8");
        await expect(drillsSection.locator(".dsv-month")).toHaveCount(1);
        await expect(drillsSection).toContainText("August");
        await monthFilter.selectOption("all");
        await expect(drillsSection.locator(".dsv-month")).toHaveCount(12);
        // Section order: drills, monthly home checks, HM checklists, service
        // logs (HM content at the bottom).
        const order = await page.evaluate(() => {
          const html = document.querySelector(".site-detail-panel")?.innerHTML ?? "";
          return [
            html.indexOf("Emergency drills"),
            html.indexOf("Monthly home checks"),
            html.indexOf("HM weekly checklists"),
            html.indexOf("Weekly service logs"),
          ];
        });
        expect(order[0], "drills first").toBeGreaterThan(-1);
        expect(order[1], "monthly checks after drills").toBeGreaterThan(order[0]);
        expect(order[2], "HM checklists near bottom").toBeGreaterThan(order[1]);
        expect(order[3], "service logs at bottom").toBeGreaterThan(order[2]);
        await expect(
          page.getByRole("heading", { name: /Monthly home checks/ }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "HM weekly checklists" }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "Weekly service logs" }),
        ).toBeVisible();
      }
      if (label === "QA Review") {
        await expect(page.locator(".site-detail-panel .empty-state svg")).toHaveCount(0);
        await expect(page.getByRole("button", { name: /Start review/ })).toBeVisible();
      }
      if (label === "Shift notes") {
        await expect(
          page
            .locator(".site-detail-panel")
            .getByRole("heading", { name: "Shift notes", exact: true }),
        ).toBeVisible();
      }
      const slug = label.toLowerCase().replace(/\s+/g, "_");
      await page.locator(".site-detail-panel").scrollIntoViewIfNeeded();
      const selectedBg = await tab.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(selectedBg, `${label} @${width} selected moss`).toBe("rgb(63, 92, 59)");
      await page.screenshot({
        path: shotPath(`tab_${slug}_${width}.png`),
        fullPage: false,
      });
      const metrics = await panelMetrics(page);
      report.push({ width, label, ...metrics });
      expect(metrics.lastTab, `${label} @${width} Staff last`).toMatch(/Staff/);
      expect(metrics.peopleHits, `${label} @${width} People wording`).toBe(0);
      // UI rectification 2026-10-28: at desktop widths the strip wraps so
      // every tab label stays fully visible (no fade over the active pill);
      // at phone widths it remains a single scrolling row.
      expect(metrics.tabWrap, `${label} @${width} tab wrap mode`).toBe(
        width >= 861 ? "wrap" : "nowrap",
      );
      expect(metrics.bodyOverflow, `${label} @${width} page overflow`).toBeLessThanOrEqual(8);
    }
  }

  console.log("TAB_AUDIT " + JSON.stringify(report, null, 2));
});
