// Real clock: the fixtures' fake clock hides the browser's navigation entries,
// and reload and Back are what this file is about (as in phone-addresses).
import { test, expect, type Page } from "@playwright/test";

/**
 * Phone screens that are not about one home (Tasks, Messages, My Hub, Report
 * Library, Scheduling, Time clock) open without a home picked. From a full
 * page's bar or More they used to stop on "Select your home", and picking one
 * opened Home; Report Library lost its place on a reload and on Back too.
 */
test.setTimeout(120_000);
test.use({ viewport: { width: 390, height: 844 } });

type Screen = {
  title: string;
  /** Its row: in More, or its own button on the bottom bar. */
  row: { in: "More" | "bar"; name: RegExp };
  /** The address it carries; Report Library shares the landing page's. */
  address: string;
  /** Something only the open screen shows. */
  shows: (page: Page) => ReturnType<Page["locator"]>;
};

const main = (page: Page) => page.locator(".msh-main");
const title = (page: Page) => page.locator(".msh-subheader strong");
const bar = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "More" });

const SCREENS: Screen[] = [
  { title: "My Tasks", row: { in: "bar", name: /^Tasks/ }, address: "tasks", shows: (page) => main(page).getByText(/^Your due and priority work/) },
  { title: "Messages", row: { in: "More", name: /^Messages/ }, address: "messages", shows: (page) => main(page).getByText(/^Conversations with other staff/) },
  { title: "My Hub", row: { in: "More", name: /^My Hub/ }, address: "my-hub", shows: (page) => main(page).getByText(/^Your employee hub at/) },
  { title: "Report Library", row: { in: "More", name: /^Report Library/ }, address: "overview", shows: (page) => main(page).getByLabel("Search reports") },
  { title: "Scheduling", row: { in: "More", name: /^Scheduling/ }, address: "scheduling", shows: (page) => main(page).getByRole("group", { name: "Week" }) },
  { title: "Time clock", row: { in: "More", name: /^Time Clock/ }, address: "time-clock", shows: (page) => main(page).getByRole("heading", { name: "Today's punches" }) },
];

async function signIn(page: Page, address: string, username = "sarah.mitchell") {
  await page.goto(address);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(main(page).or(page.locator(".topbar")).first()).toBeVisible({ timeout: 60_000 });
}

/** Signed in, on Home, with no home picked. */
async function homeWithNonePicked(page: Page) {
  await signIn(page, "/");
  await page.getByRole("button", { name: "‹ Home" }).click();
  await expect(page.getByRole("heading", { name: "Your day today" })).toBeVisible();
}

async function openRow(page: Page, row: Screen["row"]) {
  if (row.in === "More") await bar(page).getByRole("button", { name: /^More/ }).click();
  await (row.in === "More" ? sheet(page) : bar(page)).getByRole("button", { name: row.name }).click();
}

async function openAppointments(page: Page) {
  await openRow(page, { in: "More", name: /^Appointments/ });
  await expect(page).toHaveURL(/#\/appointments$/);
  await expect(main(page)).toHaveCount(0);
}

async function expectOpen(page: Page, screen: Screen) {
  await expect(title(page)).toHaveText(screen.title);
  await expect(page).toHaveURL(new RegExp(`#/${screen.address}$`));
  await expect(screen.shows(page)).toBeVisible();
  // Opening it picked no home on the person's behalf.
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("complyrer.mobileSite.")))).toEqual([]);
}

async function expectRowMarked(page: Page, row: Screen["row"]) {
  if (row.in === "bar") {
    await expect(bar(page).getByRole("button", { name: row.name })).toHaveAttribute("aria-current", "page");
    return;
  }
  await bar(page).getByRole("button", { name: /^More/ }).click();
  await expect(sheet(page).getByRole("button", { name: row.name })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
}

for (const screen of SCREENS) {
  test(`${screen.title}: its row on a full page opens it, and reload, Back and Forward hold it`, async ({ page }) => {
    await homeWithNonePicked(page);
    await openAppointments(page);
    await openRow(page, screen.row);
    await expectOpen(page, screen);
    await expectRowMarked(page, screen.row);
    await page.reload();
    await expectOpen(page, screen);
    // One step back is the full page it was opened from.
    await page.goBack();
    await expect(page).toHaveURL(/#\/appointments$/);
    await expect(main(page)).toHaveCount(0);
    await page.goForward();
    await expectOpen(page, screen);
  });

  test(`${screen.title}: opened in the phone view, a reload keeps it`, async ({ page }) => {
    await homeWithNonePicked(page);
    await openRow(page, screen.row);
    await expectOpen(page, screen);
    await page.reload();
    await expectOpen(page, screen);
  });

  test(`${screen.title}: Back from a full page opened over it returns to it`, async ({ page }) => {
    await homeWithNonePicked(page);
    await openRow(page, screen.row);
    await expectOpen(page, screen);
    await openAppointments(page);
    await page.goBack();
    await expectOpen(page, screen);
  });

  if (screen.address !== "overview") {
    test(`${screen.title}: a link opens it, through a reload`, async ({ page }) => {
      await signIn(page, `/#/${screen.address}`);
      await expectOpen(page, screen);
      await page.reload();
      await expectOpen(page, screen);
    });
  }
}

test("a Report Library link opens the full page at its own address, through a reload", async ({ page }) => {
  await signIn(page, "/#/reports");
  for (const again of [true, false]) {
    await expect(page.locator(".topbar")).toBeVisible();
    await expect(page).toHaveURL(/#\/reports$/);
    await expect(page.getByRole("heading", { name: "Report Library" }).first()).toBeVisible();
    if (again) await page.reload();
  }
});

test("the address wins over the screen a full page last asked for", async ({ page }) => {
  await homeWithNonePicked(page);
  await openAppointments(page);
  await openRow(page, SCREENS[3].row);
  await expectOpen(page, SCREENS[3]);
  await openAppointments(page);
  await page.evaluate(() => { window.location.hash = "#/tasks"; });
  await expectOpen(page, SCREENS[0]);
  await openAppointments(page);
  await page.evaluate(() => { window.location.hash = "#/messages"; });
  await expectOpen(page, SCREENS[1]);
});

test("a screen left in the tab opens only for someone whose tiles offer it", async ({ page }) => {
  // HR has several homes and no Report Library.
  await signIn(page, "/", "tanya.brooks");
  await page.evaluate(() => window.history.replaceState({ mobileView: "reports" }, "", window.location.hash));
  await page.reload();
  await expect(title(page)).toHaveText("Select your home");
  await expect(main(page).getByLabel("Search reports")).toHaveCount(0);
});

test("Home and Switch home on a full page still lead to the home picker", async ({ page }) => {
  await homeWithNonePicked(page);
  await openAppointments(page);
  await openRow(page, { in: "bar", name: /^Home/ });
  await expect(title(page)).toHaveText("Select your home");
  await openAppointments(page);
  await openRow(page, { in: "More", name: /^Switch home/ });
  await expect(title(page)).toHaveText("Select your home");
});
