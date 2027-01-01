import { test, expect, homePickerShown, reloadWithDemoEdit, type Page } from "./fixtures";

const PASSWORD = "Evergreen!demo1";

async function signIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}

async function openCounts(page: Page) {
  await page.evaluate(() => { location.hash = "#/controlled-counts"; });
  await expect(page.getByRole("heading", { name: "Controlled counts", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /shift change/ })).toBeVisible();
}

async function confirmPassword(page: Page) {
  await page.getByLabel("Account password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm and sign" }).click();
}

test("two people sign the shift count, and a difference stays open", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "sarah.mitchell");
  await openCounts(page);
  const lorazepam = page.getByLabel(/Lorazepam/);
  await expect(page.locator(".cc-sheet")).not.toContainText("expected");
  const sign = page.getByRole("button", { name: "Sign as the outgoing staff" });
  await expect(sign).toBeDisabled();
  await lorazepam.fill("1");
  await expect(sign).toBeDisabled();
  await expect(page.getByText(/Enter the count for .+ Oxycodone to sign\.$/)).toBeVisible();
  await page.getByLabel(/Oxycodone/).fill("1");
  await expect(sign).toBeEnabled();
  await expect(page.locator(".cc-sheet")).not.toContainText("match");
  await page.getByRole("button", { name: "Sign as the outgoing staff" }).click();
  await confirmPassword(page);
  // Refused without giving the figure, with the first one off in focus.
  await expect(page.getByText("Does not match the records")).toHaveCount(2);
  await expect(page.locator(".cc-sheet")).not.toContainText("expected");
  await expect(page.locator(".cc-count").first()).toBeFocused();
  for (const note of await page.getByLabel(/say what you know/).all()) await note.fill("Not in the bottle");
  await page.getByRole("button", { name: "Sign as the outgoing staff" }).click();
  await expect(page.getByText("Needs a second signature")).toBeVisible();
  await expect(page.getByRole("button", { name: /sign as the oncoming staff/ })).toHaveCount(0);

  await page.getByRole("button", { name: /Sign out/ }).first().click();
  await signIn(page, "alex.morgan");
  await openCounts(page);
  await page.getByRole("button", { name: /sign as the oncoming staff/ }).click();
  await confirmPassword(page);
  await expect(page.getByText("Signed by two people", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "2 open discrepancies" })).toBeVisible();
});

const CEDAR = "00000000-0000-4000-8000-000000000011";
const WILLOW = "00000000-0000-4000-8000-000000000012";

/** Counts owed for two days at Cedar; nothing at Willow is controlled. */
async function oneHomeOwesCounts(page: Page) {
  await reloadWithDemoEdit(page, (db) => {
    const homeOf = new Map(db.individuals.map((row: { id: string; siteId: string }) => [row.id, row.siteId]));
    for (const med of db.medications) {
      if (homeOf.get(med.individualId) === "00000000-0000-4000-8000-000000000012") med.controlled = false;
      else if (med.controlled) med.controlledSince = new Date(Date.now() - 2 * 86_400_000).toISOString();
    }
  });
}

test("desktop: only the home with controlled medications shows counts owed", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "melissa.grant");
  await oneHomeOwesCounts(page);
  await page.evaluate((id) => { location.hash = `#/sites/${id}`; }, CEDAR);
  await expect(page.getByRole("heading", { name: "Cedar House" }).first()).toBeVisible();
  await expect(page.getByText(/controlled counts missed/).first()).toBeVisible();

  await page.evaluate((id) => { location.hash = `#/sites/${id}`; }, WILLOW);
  await expect(page.getByRole("heading", { name: "Willow House" }).first()).toBeVisible();
  await expect(page.getByText("Loading due items…")).toHaveCount(0);
  // Not the menu entry: the Due items and the flags on the page itself.
  await expect(page.getByText(/controlled counts? missed|controlled medication count|count is off/i)).toHaveCount(0);

  // The address names the home, so the page opens on it and not on the first.
  await page.evaluate((id) => { location.hash = `#/controlled-counts/${id}`; }, WILLOW);
  await expect(page.getByText("Nothing to count")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Home", exact: true })).toHaveValue(WILLOW);
  await expect(page.getByRole("heading", { name: /Missed/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Home", exact: true }).selectOption(CEDAR);
  await expect(page).toHaveURL(new RegExp(`#/controlled-counts/${CEDAR}$`));
  await expect(page.getByRole("heading", { name: "Missed in the last 7 days" })).toBeVisible();
});

async function phoneSignIn(page: Page, username: string, home?: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (await homePickerShown(page)) await page.getByRole("button", { name: new RegExp(home!) }).first().click();
  await expect(page.locator(".msh-upnext")).toBeVisible();
}

test("phone: Up next asks for a count only at the home with controlled medications", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await phoneSignIn(page, "melissa.grant", "Cedar House");
  await oneHomeOwesCounts(page);
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  const upNext = page.locator(".msh-upnext");
  await expect(upNext.getByText(/controlled counts missed/)).toBeVisible();
  await upNext.getByText(/controlled counts missed/).click();
  await expect(page).toHaveURL(new RegExp(`#/controlled-counts/${CEDAR}$`));
  await expect(page.getByRole("heading", { name: "Missed in the last 7 days" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.evaluate((id) => { location.hash = `#/controlled-counts/${id}`; }, WILLOW);
  await expect(page.getByText("Nothing to count")).toBeVisible();
});

test("phone: Up next at a home with no controlled medications has no count", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await phoneSignIn(page, "jordan.lee");
  await oneHomeOwesCounts(page);
  const upNext = page.locator(".msh-upnext");
  // The home's own work has loaded, and none of it is a count.
  await expect(upNext.locator("button").nth(1)).toBeVisible();
  await expect(page.getByText(/controlled/i)).toHaveCount(0);
});

test("a discrepancy notice opens the home it is about, on a phone and at a desk", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "jordan.lee");
  await openCounts(page);
  await page.getByLabel(/Lorazepam/).fill("1");
  await page.getByRole("button", { name: "Sign as the outgoing staff" }).click();
  await confirmPassword(page);
  await page.getByLabel(/say what you know/).fill("Not in the bottle");
  await page.getByRole("button", { name: "Sign as the outgoing staff" }).click();
  await expect(page.getByText("Needs a second signature")).toBeVisible();
  await page.getByRole("button", { name: /Sign out/ }).first().click();

  // The program manager covers both homes, and Cedar is the first on the list.
  await signIn(page, "melissa.grant");
  await page.keyboard.press("Escape");
  await page.locator(".notif-bell").click();
  await page.locator(".notif-list > li").filter({ hasText: "Controlled count is off" }).getByRole("button").first().click();
  await expect(page).toHaveURL(new RegExp(`#/controlled-counts/${WILLOW}$`));
  await expect(page.getByRole("combobox", { name: "Home", exact: true })).toHaveValue(WILLOW);
  await expect(page.getByRole("heading", { name: "1 open discrepancy" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  // Let the phone shell come up first. It stamps the current history entry as
  // it opens, and a goto() at that moment can return on that stamp instead of
  // on its own address; the reload then came back to the count, not to Home.
  await homePickerShown(page);
  await page.goto("/#/overview");
  await expect(page).toHaveURL(/#\/overview$/);
  await page.reload();
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  await page.locator(".msh-row").filter({ hasText: "Controlled count is off" }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/controlled-counts/${WILLOW}$`));
  await expect(page.getByRole("heading", { name: "1 open discrepancy" })).toBeVisible();
});
