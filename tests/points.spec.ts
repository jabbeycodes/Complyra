import { test, expect, type Page } from './fixtures';

async function signIn(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Provider code').fill('EVERGREEN-MO');
  await page.getByLabel('Username').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill('Evergreen!demo1');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.topbar, .msh-tile').first()).toBeVisible();
  await page.getByRole('dialog', { name: 'Interactive demo tour' }).waitFor({ state: 'visible', timeout: 2000 }).catch(() => undefined);
  await page.keyboard.press('Escape');
}

/** Ten late clock-ins and a flagged write-up for the signed-in person. */
async function seedPoints(page: Page) {
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('"sessionUserId"'))!;
    const meta = JSON.parse(localStorage.getItem(key)!);
    const userId = meta.sessionUserId;
    const agencyId = meta.db.memberships.find((m: { userId: string }) => m.userId === userId).agencyId;
    const at = (n: number) => new Date(Date.parse('2026-09-12T12:00:00Z') - n * 3_600_000).toISOString();
    meta.db.latenessBook = {
      entries: Array.from({ length: 10 }, (_, n) => ({
        id: `p${n}`, agencyId, userId, kind: 'late_clock_in', points: 1, occurredAt: at(n), sourceKey: `s${n}`,
        disputeUntil: '2026-09-19T12:00:00.000Z', disputedAt: null, disputeReason: null, decision: null,
        decisionReason: null, decidedByName: null, writeupId: null, cleared: false,
      })),
      writeups: [{ id: 'w1', agencyId, userId, status: 'flagged', balance: 10, level: null, reason: null,
        decidedByName: null, decidedAt: null, correctiveActionId: null, flaggedAt: at(0) }],
    };
    localStorage.setItem(key, JSON.stringify(meta));
  });
  await page.reload();
}

async function openPoints(page: Page) {
  await page.locator('.sidebar').getByRole('button', { name: 'Employee Hub', exact: true }).click();
  await page.getByRole('tab', { name: 'Points' }).click();
}

async function signOut(page: Page) {
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)?.includes('"sessionUserId"'))!;
    const meta = JSON.parse(localStorage.getItem(key)!);
    meta.sessionUserId = null;
    localStorage.setItem(key, JSON.stringify(meta));
    sessionStorage.clear();
  });
}

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('staff dispute a point, the administrator keeps it and issues the write-up, staff see it to sign', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('complyrer.viewMode', 'desktop'));
  await signIn(page, 'alex.morgan');
  await seedPoints(page);
  await openPoints(page);
  const mine = page.getByRole('region', { name: 'My points' });
  await expect(mine.locator('.points-balance')).toHaveText('−10');
  await mine.getByRole('button', { name: 'Dispute' }).first().click();
  await mine.getByLabel('Why is this point wrong?').fill('The kiosk was down');
  await mine.getByRole('button', { name: 'Send dispute' }).click();
  await expect(page.getByText('Dispute sent to your managers.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'To decide' })).toHaveCount(0);

  await signOut(page);
  await signIn(page, 'sarah.mitchell');
  await openPoints(page);
  const decide = page.getByRole('region', { name: 'To decide' });
  await decide.getByRole('button', { name: 'Decide' }).click();
  await decide.getByLabel('Reason').fill('The kiosk log shows it was up');
  await decide.getByRole('button', { name: 'Keep point' }).click();
  await expect(page.getByText('Point kept.')).toBeVisible();
  await decide.getByRole('button', { name: 'Issue' }).click();
  await decide.getByLabel('What happened').fill('Ten late clock-ins');
  await decide.getByLabel('What must change').fill('Clock in on time');
  await decide.getByRole('button', { name: 'Issue write-up' }).click();
  await expect(page.getByText('Write-up issued.')).toBeVisible();
  await expect(page.getByText('Nobody has lost points.')).toBeVisible();
  await signOut(page);
  await signIn(page, 'alex.morgan');
  await openPoints(page);
  await expect(page.getByText(/Cleared by a write-up/).first()).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await noOverflow(page), `width ${width}`).toBe(true);
  }
  await expect(page.getByRole('heading', { name: 'My Schedule' })).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('points-1440.png'), fullPage: true });
  await page.getByRole('tab', { name: 'Performance' }).click();
  await expect(page.getByText('Corrective action — Verbal warning')).toBeVisible();
});

test('phone: points open from My Hub and fit at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, 'alex.morgan');
  await seedPoints(page);
  await page.getByRole('button', { name: /Employee Hub|My Hub/ }).first().click();
  const toHubHome = page.getByRole('button', { name: '‹ My Hub' });
  const points = page.getByRole('button', { name: /^Points/ });
  await toHubHome.or(points).first().waitFor();
  if (await toHubHome.isVisible()) await toHubHome.click();
  await points.click();
  await expect(page.getByRole('region', { name: 'My points' })).toBeVisible();
  await page.getByRole('button', { name: 'Dispute' }).first().click();
  expect(await noOverflow(page)).toBe(true);
  const box = await page.getByRole('button', { name: 'Send dispute' }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: test.info().outputPath('points-320.png') });
});
