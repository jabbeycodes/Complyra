// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// and reload and Back are what this file is about (as in phone-addresses).
import { test, expect, type Page } from "@playwright/test";

/**
 * Follow-up to #608: every house-scoped phone screen asks for its home itself
 * when none is picked. They used to open blank from More (Individuals said
 * "No Individuals at this home."), and a link or a reload went to the general
 * home picker and lost the screen's address.
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });

type Screen = {
  title: string;
  ask: string;
  /** Its address; QA Review shares the landing page's. */
  slug?: string;
  /** Its row: in More, or its own button on the bottom bar. */
  row?: { in: "More" | "bar"; name: RegExp };
  /** What the screen shows once Cedar House is picked. */
  shows: (page: Page) => ReturnType<Page["locator"]>;
};

const main = (page: Page) => page.locator(".msh-main");
const person = (page: Page) => main(page).getByRole("button", { name: /Ellis Hart/ }).first();

const SCREENS: Screen[] = [
  { title: "Health", ask: "Pick a home to see its health records", slug: "health", row: { in: "More", name: /^Health/ }, shows: person },
  { title: "Medications", ask: "Pick a home to see its medications", slug: "medications", shows: person },
  { title: "ISP Data", ask: "Pick a home to see its ISP data", slug: "isp-data", row: { in: "More", name: /^ISP Data/ }, shows: person },
  {
    title: "Quick log", ask: "Pick a home to open its quick log", slug: "quick-log", row: { in: "More", name: /^Quick log/ },
    shows: (page) => main(page).getByRole("button", { name: /Mileage/ }).first(),
  },
  {
    title: "House Card", ask: "Pick a home to see its house card", slug: "house-card", row: { in: "More", name: /^House Card/ },
    shows: (page) => main(page).getByRole("heading", { name: "This month" }),
  },
  { title: "Individuals", ask: "Pick a home to see its Individuals", slug: "people", row: { in: "bar", name: /^People/ }, shows: person },
  {
    title: "Event Reports", ask: "Pick a home to see its event reports", slug: "event-reports", row: { in: "More", name: /^Event Reports/ },
    shows: (page) => main(page).getByRole("heading", { name: "Event reports (GER) — Cedar House" }),
  },
  {
    title: "QA Review", ask: "Pick a home to see its QA reviews", row: { in: "More", name: /^QA Review/ },
    shows: (page) => main(page).getByText(/^Quarterly QA audits for Cedar House/),
  },
];

const title = (page: Page) => page.locator(".msh-subheader strong");
const bar = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "More" });
const cedar = (page: Page) => main(page).getByRole("button", { name: /Cedar House/ });

async function signIn(page: Page, address: string, username = "sarah.mitchell") {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(main(page)).toBeVisible({ timeout: 60_000 });
}

/** Signed in, on Home, with no home picked. */
async function homeWithNoneAsked(page: Page) {
  await signIn(page, "/");
  await page.getByRole("button", { name: "‹ Home" }).click();
  await expect(page.getByRole("heading", { name: "Your day today" })).toBeVisible();
}

async function openRow(page: Page, row: NonNullable<Screen["row"]>) {
  if (row.in === "More") await bar(page).getByRole("button", { name: /^More/ }).click();
  await (row.in === "More" ? sheet(page) : bar(page)).getByRole("button", { name: row.name }).click();
}

async function expectRowMarked(page: Page, row: NonNullable<Screen["row"]>) {
  if (row.in === "bar") {
    await expect(bar(page).getByRole("button", { name: row.name })).toHaveAttribute("aria-current", "page");
    return;
  }
  await bar(page).getByRole("button", { name: /^More/ }).click();
  await expect(sheet(page).getByRole("button", { name: row.name })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
}

async function expectAddress(page: Page, screen: Screen) {
  if (screen.slug) await expect(page).toHaveURL(new RegExp(`#/${screen.slug}$`));
}

async function expectAsks(page: Page, screen: Screen) {
  await expect(page.getByRole("heading", { name: screen.ask })).toBeVisible();
  await expect(title(page)).toHaveText(screen.title);
  await expect(cedar(page)).toBeVisible();
  await expect(page.getByText("No Individuals at this home.")).toHaveCount(0);
  await expectAddress(page, screen);
}

async function expectOpen(page: Page, screen: Screen) {
  await expect(screen.shows(page)).toBeVisible();
  await expect(title(page)).toHaveText(screen.title);
  await expect(page.getByRole("heading", { name: screen.ask })).toHaveCount(0);
  await expect(page.locator(".msh-brand-home")).toContainText("Cedar House");
  await expectAddress(page, screen);
}

for (const screen of SCREENS) {
  const { row, slug } = screen;

  if (slug) {
    test(`${screen.title}: a link with no home picked asks in place, through a reload, then opens`, async ({ page }) => {
      await signIn(page, `/#/${slug}`);
      await expectAsks(page, screen);
      if (row) await expectRowMarked(page, row);
      await page.reload();
      await expectAsks(page, screen);
      await cedar(page).click();
      await expectOpen(page, screen);
      await page.reload();
      await expectOpen(page, screen);
    });
  }

  if (row) {
    test(`${screen.title}: its row with no home picked asks in place, and reload and Back hold it`, async ({ page }) => {
      await homeWithNoneAsked(page);
      await openRow(page, row);
      await expectAsks(page, screen);
      await expectRowMarked(page, row);
      await page.reload();
      await expectAsks(page, screen);
      // Away, and Back to the question.
      await bar(page).getByRole("button", { name: /^Tasks/ }).click();
      await expect(title(page)).toHaveText("My Tasks");
      await page.goBack();
      await expectAsks(page, screen);
      await cedar(page).click();
      await expectOpen(page, screen);
      // One step back leaves the screen: the pick added no picker to walk through.
      await page.goBack();
      await expect(page.locator(".msh-greeting")).toBeVisible();
    });

    test(`${screen.title}: its row on a full page, with no home picked, asks in place`, async ({ page }) => {
      await homeWithNoneAsked(page);
      await openRow(page, { in: "More", name: /^Appointments/ });
      await expect(main(page)).toHaveCount(0);
      await openRow(page, row);
      await expectAsks(page, screen);
      await cedar(page).click();
      await expectOpen(page, screen);
    });
  }
}

test("Medications asks with no pass tabs, and its back button leads to Health, which asks too", async ({ page }) => {
  await signIn(page, "/#/medications");
  await expectAsks(page, SCREENS[1]);
  await page.getByRole("button", { name: "‹ Health" }).click();
  await expectAsks(page, SCREENS[0]);
});

test("a link followed while the shell is up asks at the same address", async ({ page }) => {
  await signIn(page, "/");
  await page.evaluate(() => { window.location.hash = "#/quick-log"; });
  await expectAsks(page, SCREENS[3]);
});

test("HR is asked only for the screens its role has, by a link or by what the tab last held", async ({ page }) => {
  await signIn(page, "/#/health", "tanya.brooks");
  for (const slug of ["health", "medications", "isp-data", "house-card", "people", "event-reports"]) {
    await page.goto(`/#/${slug}`);
    await page.reload();
    await expect(title(page)).toHaveText("Select your home");
    await expect(page).not.toHaveURL(new RegExp(slug));
  }
  // A screen left in the tab by someone else is not reopened for HR either.
  await page.evaluate(() => window.history.replaceState({ mobileView: "qa" }, "", window.location.hash));
  await page.reload();
  await expect(title(page)).toHaveText("Select your home");
  await expect(page.getByRole("heading", { name: /^Pick a home to/ })).toHaveCount(0);
  // HR does have Quick log (mileage), so that one asks.
  await page.goto("/#/quick-log");
  await page.reload();
  await expectAsks(page, SCREENS[3]);
});

test("every question fits a 320px phone, each home a finger's size and clear of the bars", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, "/");
  for (const screen of SCREENS.filter((entry) => entry.slug)) {
    await page.evaluate((slug) => { window.location.hash = `#/${slug}`; }, screen.slug!);
    await expectAsks(page, screen);
    const sub = (await page.locator(".msh-subheader").boundingBox())!;
    const heading = (await page.getByRole("heading", { name: screen.ask }).boundingBox())!;
    expect(heading.y).toBeGreaterThanOrEqual(sub.y + sub.height - 1);
    expect(heading.x + heading.width).toBeLessThanOrEqual(320);
    for (const home of await main(page).locator(".msh-list .msh-row").all()) {
      const box = (await home.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const last = (await main(page).locator(".msh-list .msh-row").last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
  }
});
