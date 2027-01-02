import { test, expect, type Page } from './fixtures';
async function login(page: Page, username = 'sarah.mitchell') {
  // These specs assert on the desktop layout, including at phone
  // width. Since PR #134 a phone sign-in lands in the mobile shell;
  // the desktop layout is what a user gets after picking "Desktop
  // view" once — the pick persists (the app reads
  // complyrer.viewMode at boot), so seed it before the app loads.
  await page.addInitScript(() => {
    localStorage.setItem('complyrer.viewMode', 'desktop');
  });
  await page.goto('/');
  await page.getByLabel('Provider code').fill('EVERGREEN-MO');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill('Evergreen!demo1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // At phone width sign-in lands in the mobile shell (PR #134) — its
  // header is the banner landmark; the desktop topbar only exists in
  // the desktop layout. Accept either.
  await expect(
    page.getByRole('banner').or(page.locator('.topbar')),
  ).toBeVisible();
}

test('Audit Me persists corrective actions and opens their risk sources', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await login(page);
  await page.getByRole('button', { name: 'Audit Me', exact: true }).click();
  await page.getByLabel('Action title').fill('Verify emergency contact folder');
  await page.getByRole('button', { name: 'Add corrective action', exact: true }).click();
  const action = page.locator('.cc-item').filter({ hasText: 'Verify emergency contact folder' });
  await expect(action).toBeVisible();
  await action.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(action).toContainText('Resolved');
  await page.reload();
  await expect(page.locator('.cc-item').filter({ hasText: 'Verify emergency contact folder' })).toContainText('Resolved');
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/audit-me-desktop.png`, fullPage: true });
  // The slice replaced the feed's deep-link anchors with buttons that
  // open the record's source evidence in place: open the corrective
  // action's source records from its title button and check the modal
  // shows that record's evidence, including its resolved status.
  const actionAfterReload = page.locator('.cc-item').filter({ hasText: 'Verify emergency contact folder' });
  await actionAfterReload.getByRole('button', { name: 'Verify emergency contact folder' }).click();
  const sources = page.getByRole('dialog', { name: 'Source records', exact: true });
  await expect(sources).toBeVisible();
  await expect(sources).toContainText('Read-only evidence');
  await expect(sources.locator('section').first()).toContainText('Verify emergency contact folder');
  await expect(sources.locator('section').first()).toContainText('Record ');
  await expect(sources.locator('.audit-source-value', { hasText: 'resolved' })).toBeVisible();
  await sources.getByRole('button', { name: 'Close dialog' }).click();
  await expect(sources).not.toBeVisible();
  // Leave Audit Me via the sidebar so the Command Center unmounts.
  await page.locator('.sidebar').getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.cc-wrap')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Quarterly QA creates, scores, reloads and exports a site audit', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'QA Review', exact: true }).click();
  await page.locator('.qa-new-audit').getByRole('combobox').first().selectOption({ label: 'Cedar House' });
  // The demo showcase pre-finalizes the current quarter's audit for every
  // site, and createQaAudit is idempotent per (site, year, quarter), so
  // starting a review for the current period returns that locked audit.
  // Pick an unoccupied period (2027, same quarter) to exercise the real
  // create → score flow.
  await page.locator('.qa-new-audit').getByLabel('Year').fill('2027');
  await page.getByRole('button', { name: 'Start review', exact: true }).click();
  await page.getByRole('button', { name: /Home environment/ }).click();
  const item = page.locator('.qa-item:not(.qa-item--locked)').first();
  // #434: the QA answers read Available / Not available / Not applicable
  // (stored yes / no / na). exact keeps "Available" from matching
  // "Not available".
  await item.getByRole('button', { name: 'Available', exact: true }).click();
  await expect(item.getByRole('button', { name: 'Available', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(item.getByRole('button', { name: 'Not available', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/qa-audit-desktop.png`, fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await page.reload();
  await expect(page.locator('.qa-list')).toContainText('Cedar House');
});

test('Audit pages stay usable on a phone and invalid routes recover', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Audit Me', exact: true }).click();
  await expect(page.getByLabel('Action title')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/audit-me-phone.png`, fullPage: false });
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'QA Review', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start review', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/#nonexistent-page');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
});
