import { test, expect, type Page } from "./fixtures";
import { answerHostedHub, serveHostedHub } from "./hosted-hub";

/**
 * T816 / T812: the highlighted tab and the content under it always agree.
 *
 * ui-sdk keeps a leaving tab panel on screen until every animation inside it
 * has finished, so the old section stood above the new one, under the new
 * tab's highlight. How long depended on whatever was moving in it, so these
 * put one slow animation there instead of hoping for a slow machine.
 */
test.setTimeout(120_000);

async function signIn(page: Page, origin = "/") {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto(origin);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO", { timeout: 60_000 });
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
}

/** Presses a tab while something in the open panel is still moving; returns every drawn frame that disagreed. */
const switchTab = (page: Page, tab: string) => page.evaluate((tab) => new Promise<string[]>((done) => {
  const target = [...document.querySelectorAll<HTMLElement>("main [role=tab]")]
    .find((el) => el.textContent!.trim().startsWith(tab))!;
  const shown = () => [...document.querySelectorAll<HTMLElement>("main [role=tabpanel]")].filter((el) => el.getClientRects().length);
  const leaving = shown()[0];
  (leaving.firstElementChild ?? leaving).animate([{ opacity: 1 }, { opacity: 0.99 }], 1500);
  const wrong = new Set<string>();
  const until = performance.now() + 700;
  const look = () => {
    const selected = target.closest("[role=tablist]")!.querySelector("[aria-selected=true]")!;
    const panels = shown();
    if (selected !== target) wrong.add(`${selected.textContent} stayed selected`);
    if (panels.length !== 1) wrong.add(`${panels.length} panels on screen`);
    for (const panel of panels) if (panel.getAttribute("aria-labelledby") !== selected.id) wrong.add(`the old section under "${tab}"`);
    if (performance.now() < until) requestAnimationFrame(look);
    else done([...wrong]);
  };
  target.click();
  requestAnimationFrame(look);
}), tab);

test("Employee Hub: only the chosen section is on screen after a tab press", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => void (location.hash = "#/hub"));
  await expect(page.getByRole("heading", { name: "My Schedule" })).toBeVisible();
  for (const tab of ["Documents", "Timecards", "Binder Board", "My Schedule"]) {
    expect(await switchTab(page, tab), tab).toEqual([]);
  }
});

test("other tabbed pages follow the same rule", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => void (location.hash = "#/qa"));
  const tabs = page.locator("main").getByRole("tablist").first().getByRole("tab");
  await expect(tabs.first()).toBeVisible({ timeout: 30_000 });
  const second = (await tabs.nth(1).textContent())!.trim();
  expect(await switchTab(page, second), second).toEqual([]);
});

test.describe("Candidates (hosted only)", () => {
  let hosted: Awaited<ReturnType<typeof serveHostedHub>>;
  test.beforeAll(async () => { hosted = await serveHostedHub(); });
  test.afterAll(() => hosted?.close());

  for (const [outcome, name] of [["answers", "shows a count only once the list is read"], ["fails", "a failed list says so and can be tried again"]] as const) {
    test(name, async ({ page }) => {
      const unexpected = await answerHostedHub(page);
      let release = () => {};
      const held = new Promise<void>((resolve) => { release = resolve; });
      let fail = outcome === "fails";
      await page.route("**/rpc/candidate_intake_manage", async (route) => {
        if (route.request().method() === "OPTIONS") return route.fallback();
        await held;
        if (!fail) return route.fallback();
        return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { message: "The list could not be read." } });
      });
      await signIn(page, hosted.origin);
      await page.evaluate(() => void (location.hash = "#/hub/candidates"));
      const panel = page.getByRole("tabpanel", { name: "Candidates" });
      await expect(panel.getByRole("status").filter({ hasText: "Loading candidates…" })).toBeVisible({ timeout: 30_000 });
      await expect(panel.getByText("0 records")).toHaveCount(0);
      release();
      if (outcome === "fails") {
        await expect(panel.getByRole("alert")).toHaveText("The list could not be read.");
        await expect(panel.getByText(/Loading candidates|0 records/)).toHaveCount(0);
        fail = false;
        await panel.getByRole("button", { name: "Try again" }).click();
      }
      await expect(panel.locator(".candidate-filter-result")).toContainText(/^\d+ records/);
      await expect(panel.getByText("Loading candidates…")).toHaveCount(0);
      await expect(panel.getByRole("alert")).toHaveCount(0);
      expect(unexpected.filter((call) => !call.startsWith("my_employee_onboarding"))).toEqual([]);
    });
  }
});
