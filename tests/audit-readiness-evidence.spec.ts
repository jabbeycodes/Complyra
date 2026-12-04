import { test, expect, type Page } from './fixtures';

/** Audit item C1: Audit Me scores stored records and never invents a pass. */
async function login(page: Page, username = 'sarah.mitchell') {
  await page.addInitScript(() => localStorage.setItem('complyrer.viewMode', 'desktop'));
  await page.goto('/');
  await page.getByLabel('Provider code').fill('EVERGREEN-MO');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill('Evergreen!demo1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.topbar')).toBeVisible();
}

test('Audit Me shows coverage, real staff gaps and no percentage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page);
  await page.getByRole('button', { name: 'Audit Me', exact: true }).click();
  const section = page.locator('section[aria-labelledby="cc-readiness"]');
  await expect(section).toContainText(/\d+ of 16 checks evaluated/);
  await expect(section).toContainText('Not enough evidence');
  await expect(section).not.toContainText('of evaluated checks met');
  await section.getByRole('button', { name: /Staff training/ }).click();
  await expect(section).toContainText('First Aid/CPR');
  await section.getByRole('button', { name: /Provider certification/ }).click();
  await expect(section.getByText('Not evaluated', { exact: true }).first()).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1050 });
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/readiness-${width}.png` });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    // Nothing inside a check is clipped.
    const clipped = await section.locator('.cc-item-body').evaluateAll(
      (nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).length,
    );
    expect(clipped).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('An administrator maps a training requirement to a DMH check', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: 'Employee Hub', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Team Compliance' }).click();
  const card = page.getByRole('region', { name: 'Team compliance' });
  await expect(card.getByRole('table')).toBeVisible();
  const cardWidth = () => card.evaluate((node) => node.scrollWidth);
  const before = await cardWidth();
  await page.getByRole('button', { name: 'Requirement', exact: true }).click();
  // The form never widens the page beyond what the staff table already takes.
  expect(await cardWidth()).toBeLessThanOrEqual(before);
  await page.getByLabel(/^Key/).fill('chk-5-08');
  await page.getByLabel('Label', { exact: true }).fill('Event-reporting training');
  const check = page.getByLabel('Counts toward DMH check in Audit Me');
  await check.click();
  await page.getByRole('option', { name: 'Event-reporting training' }).click();
  await page.getByRole('button', { name: 'Save requirement' }).click();
  await expect(page.locator('.hub-error')).toContainText('proven by a training');
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/readiness-mapping.png`, fullPage: true });
  await page.getByLabel(/^Kind/).click();
  await page.getByRole('option', { name: 'Training', exact: true }).click();
  await page.getByLabel('Renews every (days)').fill('365');
  await page.getByRole('button', { name: 'Save requirement' }).click();
  await expect(page.getByRole('columnheader', { name: /Event-reporting/ })).toBeVisible();
});
