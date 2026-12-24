import { test, expect, type Page } from "./fixtures";

// T495 (2026-12-18): admin password-reset completion and sign-in lockout,
// end to end in the demo build.
//
// The retest saw a reset link open the bare Sign in page with no form and no
// error. Its token had been read back through the browser harness at 56
// characters (a known truncation artifact), and the app only recognised a
// set-password address carrying exactly 64 hex characters — anything else
// fell through to Sign in. These specs carry the link machine-exactly (read
// from the DOM, length-gated) and prove: the exact link completes signed
// out; a cut-short, unknown, or already-used link explains itself on open;
// the old password stays invalid; 5 failed tries lock sign-in (even the
// right password); and an administrator's unlock restores it, logged.

test.setTimeout(120_000);

const CODE = "EVERGREEN-MO";
const DEMO_PASSWORD = "Evergreen!demo1";
const STAFF_NAME = "Alex Morgan";
const STAFF_USERNAME = "alex.morgan";

// The app-wide screen-reader announcer (data-ui-sdk-announcer) is also a
// live region with role alert/status; assert on the page's own message.
const alertOn = (page: Page) => page.locator('[role="alert"]:not([data-ui-sdk-announcer])');
const statusOn = (page: Page) => page.locator('[role="status"]:not([data-ui-sdk-announcer])');

async function signIn(page: Page, username: string, password: string) {
  await page.getByLabel("Provider code").fill(CODE);
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectSignedIn(page: Page) {
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({ timeout: 15_000 });
}

async function dismissTour(page: Page) {
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
}

async function openAccess(page: Page) {
  await dismissTour(page);
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Staff", exact: true }).click();
  await page.getByLabel("Search staff").fill(STAFF_NAME);
  await page.getByRole("button", { name: `Manage access for ${STAFF_NAME}` }).click();
  return page.getByRole("dialog", { name: `Access for ${STAFF_NAME}` });
}

/** Admin issues a reset and returns the link, read machine-exactly. */
async function issueReset(page: Page) {
  await page.goto("/");
  await signIn(page, "sarah.mitchell", DEMO_PASSWORD);
  await expectSignedIn(page);
  const dialog = await openAccess(page);
  await dialog.getByRole("button", { name: "Reset password" }).click();
  await dialog.getByLabel("Reason for reset").fill("Locked out of the phone app");
  await dialog.getByRole("button", { name: "Confirm password reset" }).click();
  await dialog.getByRole("button", { name: /Show/ }).click();
  const link = (await dialog.locator(".onetime-secret-value").textContent())?.trim() ?? "";
  // Length gate: the whole link, token exactly 64 hex characters.
  const token = /#\/set-password\/([0-9a-f]+)$/.exec(link)?.[1] ?? "";
  expect(token.length, `token read back at ${token.length} characters`).toBe(64);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await signOut(page);
  return { link, token };
}

test("an exact-token reset link completes signed out; the old password stays invalid; a reused link explains itself", async ({ page }) => {
  const { link } = await issueReset(page);

  // Signed out, open the exact link.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Set your password" })).toBeVisible();
  await expect(page.getByLabel("Provider code")).toHaveCount(0);
  await page.getByLabel("New password", { exact: true }).fill("ChosenByStaff!7");
  await page.getByLabel("Confirm new password").fill("ChosenByStaff!7");
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.getByRole("heading", { name: "Password updated" })).toBeVisible();
  await expect(statusOn(page)).toContainText("Sarah Mitchell requested this password reset");

  // The same link again: plain explanation, not a form and not Sign in.
  // (Leave first: a goto to the identical URL is a no-op in the app.)
  await page.goto("/");
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await page.goto(link);
  await expect(alertOn(page)).toContainText("expired, was already used, or was replaced");
  await expect(page.getByLabel("New password", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Provider code")).toHaveCount(0);

  await page.getByRole("button", { name: "Back to sign in" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  // The old password is still refused.
  await signIn(page, STAFF_USERNAME, DEMO_PASSWORD);
  await expect(alertOn(page)).toContainText("not recognized");
  // The new one works.
  await signIn(page, STAFF_USERNAME, "ChosenByStaff!7");
  await expectSignedIn(page);
});

test("a cut-short or unknown reset link explains itself instead of opening Sign in", async ({ page }) => {
  const { link, token } = await issueReset(page);

  // The retest's artifact: the same link cut to 56 token characters.
  await page.goto(link.replace(token, token.slice(0, 56)));
  await expect(alertOn(page)).toContainText("not complete");
  await expect(page.getByLabel("Provider code")).toHaveCount(0);

  // A whole-looking link that the server does not know.
  await page.goto(link.replace(token, "0".repeat(64)));
  await expect(alertOn(page)).toContainText("expired, was already used, or was replaced");
  await expect(page.getByLabel("Provider code")).toHaveCount(0);

  // An empty token.
  await page.goto(link.replace(`/${token}`, ""));
  await expect(alertOn(page)).toContainText("not complete");

  // The real link still works after those misses.
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Set your password" })).toBeVisible();
});

test("5 failed sign-ins lock the account, even the right password; an administrator's unlock restores it", async ({ page }) => {
  await page.goto("/");
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await signIn(page, STAFF_USERNAME, `Wrong-${attempt}`);
    const alert = alertOn(page);
    await expect(alert).toContainText("not recognized");
    if (attempt === 3) await expect(alert).toContainText("2 more tries before sign-in is paused for 15 minutes");
    if (attempt === 4) await expect(alert).toContainText("1 more try before sign-in is paused for 15 minutes");
  }
  await signIn(page, STAFF_USERNAME, "Wrong-5");
  await expect(alertOn(page)).toContainText("Too many sign-in attempts");
  // Locked: the right password is refused too.
  await signIn(page, STAFF_USERNAME, DEMO_PASSWORD);
  await expect(alertOn(page)).toContainText("Too many sign-in attempts");

  // An administrator sees the lock and clears it.
  await signIn(page, "sarah.mitchell", DEMO_PASSWORD);
  await expectSignedIn(page);
  const dialog = await openAccess(page);
  await expect(dialog.getByRole("status")).toContainText(`Sign-in is locked for ${STAFF_NAME} after 5 failed tries`);
  await dialog.getByRole("button", { name: "Unlock sign-in" }).click();
  await expect(dialog).toContainText("Sign-in is not locked");
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await signOut(page);

  await signIn(page, STAFF_USERNAME, DEMO_PASSWORD);
  await expectSignedIn(page);
});
