import { test, expect, type Page } from './fixtures';
import { shownSigningLink } from './one-time-link';

// T499 (2026-12-18): the consent secure-signing link, opened signed out,
// landed on the staff Sign in page instead of the signer page, stranding a
// new client's consents. The app only recognised a consent-sign address
// carrying exactly 64 lowercase hex characters; anything else — a link cut
// short when copied or read back (the browser harness reads long field
// values truncated), a trailing slash, capital hex — fell through to Sign in
// with no explanation. These specs carry the link machine-exactly (read from
// the page, length-gated) and prove: the exact link opens the signer page
// signed out, signs, and records signer, witness and date; harmless copy
// damage still opens it; a cut-short, unknown, used or empty link explains
// itself in plain words and never shows Sign in; and staff can hand their own
// signed-in device to the signer (the in-person route) without the signing
// page being taken over by the staff session.

test.setTimeout(120_000);

const SIGNER = 'Signer Person';
const WITNESS = 'Witness Person';

const alertOn = (page: Page) => page.locator('[role="alert"]:not([data-ui-sdk-announcer])');
const signingHeading = (page: Page) => page.getByRole('heading', { name: 'ComplyRer consent signing', exact: true });

async function signIn(page: Page) {
    await page.goto('/');
    await page.getByLabel('Provider code').fill('EVERGREEN-MO');
    await page.getByLabel('Username').fill('james.wilson');
    await page.getByLabel('Password', { exact: true }).fill('Evergreen!demo1');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Consents', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Consents', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Rights & consents', exact: true })).toBeVisible();
}

async function openPerson(page: Page, name?: string) {
    await page.getByRole('button', { name: /^All/ }).click();
    const button = name ? page.locator('.cw-name', { hasText: name }) : page.locator('.cw-name').first();
    const opened = (await button.first().textContent())!.trim();
    await button.first().click();
    await expect(page.getByRole('dialog', { name: opened })).toBeVisible();
    return opened;
}

/** Staff prepares a packet and issues the link; returns it read machine-exactly. */
async function issueLink(page: Page) {
    await signIn(page);
    const person = await openPerson(page);
    const packets = page.getByRole('region', { name: 'Consent packets', exact: true });
    await packets.getByText('Create a packet', { exact: true }).click();
    await packets.getByLabel('Expected signer', { exact: true }).fill(SIGNER);
    await packets.getByLabel('Expiry/review date', { exact: true }).fill('2027-09-12');
    await packets.getByRole('button', { name: 'Create draft packet', exact: true }).click();
    await packets.getByRole('button', { name: 'Generate packet', exact: true }).click();
    await packets.getByRole('button', { name: 'Issue secure link for sharing', exact: true }).click();
    const link = await shownSigningLink(packets);
    // Length gate: the whole link, token exactly 64 hex characters.
    const token = /#\/consent-sign\/([0-9a-f]+)$/.exec(link)?.[1] ?? '';
    expect(token.length, `token read back at ${token.length} characters`).toBe(64);
    return { link, token, person };
}

async function signOut(page: Page) {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByLabel('Provider code')).toBeVisible();
}

async function fillSignature(page: Page) {
    const choices = page.getByRole('combobox', { name: 'Recorded choice', exact: true });
    for (let i = 0; i < await choices.count(); i++)
        await choices.nth(i).selectOption(i === 8 ? 'group' : 'yes');
    await page.getByLabel('Printed signer name', { exact: true }).fill(SIGNER);
    await page.getByRole('combobox', { name: 'Legal authority', exact: true }).selectOption('Guardian');
    await page.getByLabel('Type your signature', { exact: true }).fill(SIGNER);
    await page.getByLabel('Witness name', { exact: true }).fill(WITNESS);
    await page.getByRole('checkbox', { name: /I reviewed every section/ }).check();
}

/**
 * The filed packet names the signer, their authority, the witness and the
 * signing date (one line per section when the packet has sections).
 */
async function expectSigners(page: Page) {
    const signers = page.locator('.packet-signers li, .cx-request p').filter({ hasText: WITNESS });
    await expect(signers.first()).toBeVisible();
    const lines = await signers.allTextContents();
    for (const line of lines) {
        expect(line.toLowerCase()).toContain(`signed by ${SIGNER.toLowerCase()}`);
        expect(line).toContain('Guardian');
        expect(line).toContain(`witness ${WITNESS}`);
        expect(line).toContain('2026-09-12');
    }
}

test('the exact link opens the signer page in a fresh signed-out tab, signs, and records signer, witness and date', async ({ page, context }) => {
    const errors: string[] = [];
    const { link, person } = await issueLink(page);
    await signOut(page);

    // A brand-new tab, signed out, opening the link as a signer would.
    const signer = await context.newPage();
    signer.on('pageerror', e => errors.push(e.message));
    await signer.goto(link);
    await expect(signingHeading(signer)).toBeVisible();
    await expect(signer.getByLabel('Provider code')).toHaveCount(0);
    await fillSignature(signer);
    await signer.getByRole('button', { name: 'Sign and submit packet', exact: true }).click();
    await expect(signer.getByRole('heading', { name: 'Signed and filed', exact: true })).toBeVisible();

    // The used link now explains itself instead of opening Sign in.
    await signer.reload();
    await expect(alertOn(signer)).toContainText('no longer available');
    await expect(signer.getByLabel('Provider code')).toHaveCount(0);
    await signer.close();

    // Staff sees the packet filed with the signer, witness and date.
    await signIn(page);
    await openPerson(page, person);
    await expect(page.getByRole('heading', { name: /— filed$/ })).toBeVisible();
    await expectSigners(page);
    expect(errors).toEqual([]);
});

test('harmless copy damage still opens the packet; a cut-short, unknown or empty link explains itself, never Sign in', async ({ page }) => {
    const { link, token } = await issueLink(page);
    await signOut(page);

    const cases: [string, string | null][] = [
        // The retest's artifact: the link read back at 57 token characters.
        [link.replace(token, token.slice(0, 57)), 'not complete'],
        [link.replace(token, ''), 'not complete'],
        [link.replace(`/${token}`, ''), 'not complete'],
        // A whole-looking token the server does not know.
        [link.replace(token, '0'.repeat(64)), 'no longer available'],
        // Mail and chat apps sometimes add a slash or change case: same token.
        [`${link}/`, null],
        [link.replace(token, token.toUpperCase()), null],
    ];
    for (const [address, message] of cases) {
        await page.goto('/');
        await expect(page.getByLabel('Provider code')).toBeVisible();
        await page.goto(address);
        await expect(signingHeading(page), address).toBeVisible();
        await expect(page.getByLabel('Provider code'), address).toHaveCount(0);
        if (message) await expect(alertOn(page), address).toContainText(message);
        else await expect(page.getByLabel('Printed signer name', { exact: true }), address).toBeVisible();
    }

    // The real link still works after those misses.
    await page.goto('/');
    await page.goto(link);
    await expect(page.getByLabel('Printed signer name', { exact: true })).toBeVisible();
});

test('in person: staff opens the link on their own signed-in device and hands it to the signer', async ({ page }) => {
    const { link, person } = await issueLink(page);
    await page.keyboard.press('Escape');

    // Same tab, still signed in: the signing page takes over the screen.
    await page.goto(link);
    await expect(signingHeading(page)).toBeVisible();
    await expect(page.locator('nav')).toHaveCount(0);
    await fillSignature(page);
    await page.getByRole('button', { name: 'Sign and submit packet', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Signed and filed', exact: true })).toBeVisible();

    // Back in the app, the staff session is intact and the packet is filed.
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Consents', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Consents', exact: true }).click();
    await openPerson(page, person);
    await expect(page.getByRole('heading', { name: /— filed$/ })).toBeVisible();
    await expectSigners(page);
});

test('the staff idle clock never takes over the signer page on a handed-over device', async ({ page }) => {
    const { token } = await issueLink(page);
    await page.evaluate(hash => { location.hash = hash; }, `#/consent-sign/${token}`);
    await expect(signingHeading(page)).toBeVisible();
    await fillSignature(page);

    // Well past the agency's 30 minutes with nobody touching the device.
    const now = await page.evaluate(() => Date.now());
    await page.clock.setFixedTime(new Date(now + 45 * 60_000));
    await page.waitForTimeout(2_500); // The idle clock ticks every second.
    await expect(page.getByRole('dialog', { name: 'You’ll be signed out soon' })).toHaveCount(0);
    await expect(signingHeading(page)).toBeVisible();
    await expect(page.getByLabel('Printed signer name', { exact: true })).toHaveValue(SIGNER);
    await expect(page.getByLabel('Type your signature', { exact: true })).toHaveValue(SIGNER);
});
