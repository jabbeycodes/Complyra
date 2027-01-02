import type { Locator } from '@playwright/test';
import { test, expect, type Page } from './fixtures';

// Agency-admin slice 4: the Settings page signposts the agency-level
// editors that live elsewhere, gated exactly as those editors are.
// Sign-in follows the pattern in agency-admin-drilldowns.spec.ts.

async function signIn(page: Page, username = 'sarah.mitchell') {
  await page.addInitScript(() => localStorage.setItem('complyrer.viewMode', 'desktop'));
  await page.goto('/');
  await page.getByLabel('Provider code').fill('EVERGREEN-MO');
  await page.getByLabel('Username').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill('Evergreen!demo1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.topbar')).toBeVisible();
  await page.getByRole('dialog', { name: 'Interactive demo tour' }).waitFor({ state: 'visible', timeout: 2000 }).catch(() => undefined);
  await page.keyboard.press('Escape');
}

async function openSettings(page: Page) {
  await page.locator('.sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
}

test('administrator: Pay settings and Punch/Clock links land on the Payroll tab editors', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await expect(page.getByRole('region', { name: 'HR, scheduling and pay' })).toBeVisible();
  await page.getByRole('button', { name: 'Open Pay settings' }).click();
  await expect(page.getByRole('heading', { name: 'Employee Hub' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Payroll' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Pay settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Clock settings' })).toBeVisible();
  // The pay-side ownership note is on the surface it describes.
  await expect(page.getByText(/These overtime rules decide pay/)).toBeVisible();
  await expect(page.getByText(/govern the clock itself/)).toBeVisible();
});

test('administrator: Binder templates link lands on the template editor itself', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Open Binder templates' }).click();
  await expect(page.getByRole('heading', { name: 'Employee Hub' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Binder Board' })).toHaveAttribute('aria-selected', 'true');
  // The link carries the Templates subview, so the template EDITOR
  // renders — not merely the board with a Templates button on it. The
  // editor's snapshot-rule note and Reset to starter control exist
  // only inside the editor; the board's summary must be absent and
  // the Templates view toggle must be the active one.
  await expect(page.locator('.binder-editor')).toBeVisible();
  await expect(page.getByText(/Snapshot rule/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset to starter' })).toBeVisible();
  await expect(page.locator('.binder-board-summary')).toHaveCount(0);
  await expect(
    page.locator('.binder-board-views').getByRole('button', { name: /Templates/ }),
  ).toHaveClass(/primary/);
});

test('administrator: Binder Board reached by ordinary navigation still opens on the board', async ({ page }) => {
  await signIn(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Employee Hub', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Employee Hub' })).toBeVisible();
  await page.getByRole('tab', { name: 'Binder Board' }).click();
  await expect(page.getByRole('tab', { name: 'Binder Board' })).toHaveAttribute('aria-selected', 'true');
  // No deep-link subview: the board view renders exactly as before —
  // summary visible, Board toggle active, no editor anywhere.
  await expect(page.locator('.binder-board-summary')).toBeVisible();
  await expect(page.locator('.binder-editor')).toHaveCount(0);
  await expect(
    page.locator('.binder-board-views').getByRole('button', { name: 'Board', exact: true }),
  ).toHaveClass(/primary/);
});

test('administrator: Delegation templates link lands on the library', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Open Delegation templates' }).click();
  await expect(page.getByRole('heading', { name: 'Delegations', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Template library' }).first()).toBeVisible();
});

test('administrator: Agency rules carry the overtime and accountability ownership notes', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('button', { name: /^Agency rules.*Whole agency/s }).click();
  await expect(page.getByText(/These overtime rules are the operational ones/)).toBeVisible();
  await expect(page.getByText(/The late clock-in rule here is an accountability rule/)).toBeVisible();
});

test('program manager: Consent types link lands on the Consents page configuration', async ({ page }) => {
  await signIn(page, 'melissa.grant');
  await openSettings(page);
  await page.getByRole('button', { name: 'Open Consent types' }).click();
  await expect(page.getByRole('button', { name: 'Configure consent types' })).toBeVisible();
});

test('DSP: no discovery section on Settings', async ({ page }) => {
  await signIn(page, 'alex.morgan');
  await openSettings(page);
  await expect(page.getByRole('region', { name: 'HR, scheduling and pay' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Agency rules' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Open (Pay settings|Binder templates|Consent types)/ })).toHaveCount(0);
});

// T814: a DSP who types the Settings address gets their own account and none
// of the agency's settings.
for (const [view, width] of [['desktop', 1440], ['mobile', 390], ['mobile', 320]] as const) {
  test(`DSP: #/settings shows only their own account (${view}, ${width}px)`, async ({ page }) => {
    await signIn(page, 'alex.morgan');
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((mode) => localStorage.setItem('complyrer.viewMode', mode), view);
    await page.goto('/#/settings');
    await page.reload();
    const sections = page.locator('.settings-section');
    await expect(page.getByRole('region', { name: 'Your account' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Open your account' })).toBeVisible();
    await expect(page.locator('section[id^="settings-"]')).toHaveCount(1);
    await expect(sections.getByText(/Provider code|Agency logo|Monthly check due dates|Idle session timeout|Electronic signature methods|Clock in and out from the phone/)).toHaveCount(0);
    await expect(page.getByText('An administrator manages your agency’s settings.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dsp-${width}.png` });
  });
}

test('Settings discovery rows hold up at phone width', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('region', { name: 'HR, scheduling and pay' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('administrator: Consent types can be configured, and the change survives a reload', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Open Consent types' }).click();
  await page.getByRole('button', { name: 'Configure consent types' }).click();
  const label = page.getByRole('dialog').getByRole('textbox').last();
  await label.fill('Photo release (agency)');
  await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Configure consent types' }).click();
  await expect(page.getByRole('dialog').locator('input[value="Photo release (agency)"]')).toBeVisible();
});

test('Settings sections fold, and the section list opens a folded one', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  const trigger = page.getByRole('region', { name: 'Signatures', exact: true }).getByRole('button', { name: /^Signatures/ });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Signatures' }).click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
});

test('Roles & access: search, unsaved guard, and a saved change reaches that role', async ({ page }) => {
  await signIn(page);
  await page.locator('.sidebar').getByRole('button', { name: 'Roles & access', exact: true }).click();
  await page.getByRole('button', { name: /DSP Direct support/ }).click();
  await page.getByLabel('Find a permission').fill('staff messaging');
  await page.getByRole('checkbox', { name: /Use staff messaging/ }).uncheck();
  await expect(page.getByText('0 added, 1 removed. Not saved yet.')).toBeVisible();
  await page.getByRole('button', { name: /HM House manager/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click();
  await page.getByRole('button', { name: 'Save access levels' }).click();
  await expect(page.getByText('No unsaved changes.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /DSP Direct support/ }).click();
  await page.getByLabel('Find a permission').fill('staff messaging');
  await expect(page.getByRole('checkbox', { name: /Use staff messaging/ })).not.toBeChecked();
  await page.getByRole('button', { name: /ADM|Administrator/ }).first().click();
  await page.getByLabel('Find a permission').fill('role access');
  await expect(page.getByRole('checkbox', { name: /Edit role access levels/ })).toBeDisabled();
});

test("administrator: changes an event deadline, with a reason, and sees what is not in use yet", async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole("button", { name: /^Agency rules.*Whole agency/s }).click();
  const rules = page.getByRole("region", { name: "Agency rules" });
  await rules.getByRole("button", { name: "Change High deadlines" }).click();
  await rules.getByLabel("Approve (hours)").fill("8");
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rules.getByRole("alert")).toHaveText("Add a reason for the change.");
  await rules.getByLabel("Close (days)").fill("1");
  await rules.getByLabel("Reason").fill("Agency policy");
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rules.getByRole("alert")).toHaveText("Closing can't be due before approval or follow-up.");
  await rules.getByLabel("Close (days)").fill("5");
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rules.getByRole("row", { name: /^High/ })).toContainText("8 hours");
  await rules.getByRole("group", { name: "Show" }).getByRole("button", { name: /^Changed/ }).click();
  await expect(rules.locator(".rule-row", { hasText: "High: approve" })).toBeVisible();
  await expect(rules.locator(".rule-row", { hasText: "Low: approve" })).toHaveCount(0);
  await rules.getByRole("group", { name: "Show" }).getByRole("button", { name: /^All/ }).click();
  await rules.getByRole("navigation", { name: "Categories" }).getByRole("button", { name: /^Monthly records/ }).click();
  await expect(rules.getByText("Provider summary due day")).toBeVisible();
  await expect(rules.getByText("Not in use yet").first()).toBeVisible();
  await rules.getByRole("navigation", { name: "Categories" }).getByRole("button", { name: /^Documentation/ }).click();
  await rules.getByRole("button", { name: /Note grace after shift end/ }).click();
  await expect(page.getByRole("dialog", { name: "Note grace after shift end" }).getByText("0 to 60 minutes")).toBeVisible();
});

test("administrator: puts settings back to the platform default, on a phone width too", async ({ page }, info) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole("button", { name: /^Agency rules.*Whole agency/s }).click();
  const rules = page.getByRole("region", { name: "Agency rules" });
  const high = rules.getByRole("row", { name: /^High/ });
  await rules.getByRole("button", { name: "Change High deadlines" }).click();
  await rules.getByLabel("Approve (hours)").fill("8");
  await rules.getByLabel("Reason").fill("Agency policy");
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(high).toContainText("8 hours");

  const atPhoneWidths = async (name: string, inView: Locator) => {
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
      await inView.scrollIntoViewIfNeeded();
      await expect(inView).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`${name}-${width}.png`), animations: "disabled" });
    }
  };

  await rules.getByRole("button", { name: "Change High deadlines" }).click();
  await rules.getByRole("button", { name: "Use defaults" }).click();
  await rules.getByLabel("Reason").fill("Back to the default");
  await atPhoneWidths("deadlines", rules.getByRole("button", { name: "Use defaults" }));
  await rules.getByRole("button", { name: "Save", exact: true }).click();
  await expect(high).not.toContainText("8 hours");
  // Only the deadline that held an override is cleared, and it is not saved as a value.
  await rules.getByRole("button", { name: "History for High deadlines" }).click();
  await expect(rules.getByRole("listitem").filter({ hasText: /: High: approve returned to the platform default/ })).toHaveCount(1);
  await expect(rules.getByText(/High: start follow-up returned|High: close returned/)).toHaveCount(0);
  await atPhoneWidths("history", rules.getByText(/High: approve returned to the platform default/).first());

  // The single-setting editor resets the same way, and says so.
  await page.setViewportSize({ width: 1440, height: 1050 });
  await rules.getByRole("navigation", { name: "Categories" }).getByRole("button", { name: /^Documentation/ }).click();
  await rules.getByRole("button", { name: /Note grace after shift end/ }).click();
  const editor = page.getByRole("dialog", { name: "Note grace after shift end" });
  await editor.getByLabel(/^New value|minutes/i).first().fill("45");
  await editor.getByRole("button", { name: /^Use the default/ }).click();
  await expect(editor.getByText(/return to the platform default and follow it/)).toBeVisible();
  await atPhoneWidths("editor", editor.getByText(/return to the platform default and follow it/));
});

test('Settings Homes and Sites & programs show the same program site count', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  await page.getByRole('button', { name: /^Homes.*Per site/s }).click();
  const settingsCount = page.getByText(/^\d+ program sites?$/);
  await expect(settingsCount).toBeVisible();
  const label = await settingsCount.innerText();

  await page.locator('.sidebar').getByRole('button', { name: 'Sites & programs', exact: true }).click();
  await expect(page.locator('.list-controls > span')).toHaveText(new RegExp(`^${label} · `));
});
