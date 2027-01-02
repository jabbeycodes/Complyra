import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from './fixtures';
import { shownSigningLink } from './one-time-link';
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
/** The page lists one row per Individual; their full record opens in a side panel. */
async function openPerson(page: Page, name?: string) {
    await page.getByRole('button', { name: /^All/ }).click();
    const button = name ? page.locator('.cw-name', { hasText: name }) : page.locator('.cw-name').first();
    const opened = (await button.first().textContent())!.trim();
    await button.first().click();
    await expect(page.getByRole('dialog', { name: opened })).toBeVisible();
    return opened;
}
async function createPacket(page: Page) {
    const person = await openPerson(page);
    const packets = page.getByRole('region', { name: 'Consent packets', exact: true });
    // Inside one Individual's panel the packet is for that Individual.
    await packets.getByText('Create a packet', { exact: true }).click();
    await packets.getByLabel('Expected signer', { exact: true }).fill('Jordan Lee');
    await packets.getByLabel('Expiry/review date', { exact: true }).fill('2027-09-12');
    await packets.getByRole('button', { name: 'Create draft packet', exact: true }).click();
    await packets.getByRole('button', { name: 'Generate packet', exact: true }).click();
    await expect(packets.getByRole('button', { name: 'Download packet', exact: true })).toBeVisible();
    return Object.assign(packets, { person });
}
async function fillSignature(page: Page) {
    const choices = page.getByRole('combobox', { name: 'Recorded choice', exact: true });
    for (let i = 0; i < await choices.count(); i++)
        await choices.nth(i).selectOption(i === 8 ? 'group' : i === 1 ? 'no' : 'yes');
    await page.getByLabel('Printed signer name', { exact: true }).fill('Jordan Lee');
    await page.getByRole('combobox', { name: 'Legal authority', exact: true }).selectOption('Guardian');
    await page.getByLabel('Type your signature', { exact: true }).fill('Jordan Lee');
    await page.getByLabel('Witness name', { exact: true }).fill('Taylor Witness');
    await page.getByRole('checkbox', { name: /I reviewed every section/ }).check();
}
test('manager packet -> account-free signing -> filed register outcomes and closed token', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await signIn(page);
    const packets = await createPacket(page);
    await packets.getByRole('button', { name: 'Issue secure link for sharing', exact: true }).click();
    const link = await shownSigningLink(packets);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByLabel('Provider code')).toBeVisible();
    await page.goto(link);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'ComplyRer consent signing', exact: true })).toBeVisible();
    await expect(page.locator('nav')).toHaveCount(0);
    await fillSignature(page);
    await page.getByRole('button', { name: 'Sign and submit packet', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Signed and filed', exact: true })).toBeVisible();
    const copy = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download your signed copy', exact: true }).click();
    expect((await copy).suggestedFilename()).toBe('Signed consent packet.pdf');
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('no longer available');
    await signIn(page);
    await openPerson(page, packets.person);
    await expect(page.getByRole('heading', { name: /— filed$/ })).toBeVisible();
    await page.locator('.consent-table details').evaluateAll(details => details.forEach(d => (d as HTMLDetailsElement).open = true));
    // The register also carries seeded records, and one of them (the
    // media consent) recorded the same 'group' choice — so scope to
    // the row this test filed, identified by its signer, Jordan Lee.
    const filedRow = page.locator('.consent-table tr').filter({ hasText: 'Jordan Lee' });
    await expect(filedRow.getByText('Recorded choice: group', { exact: true })).toBeVisible();
    await expect(page.getByText('Permission not given', { exact: false }).first()).toBeVisible();
    expect(errors).toEqual([]);
});
test('manager can download and file a signed paper packet as evidence', async ({ page }) => {
    await signIn(page);
    const packets = await createPacket(page);
    const download = page.waitForEvent('download');
    await packets.getByRole('button', { name: 'Download packet', exact: true }).click();
    const pdf = await download;
    await packets.getByRole('button', { name: 'File signed paper copy', exact: true }).click();
    const answers = page.getByRole('combobox', { name: 'Recorded choice', exact: true });
    await expect(answers).toHaveCount(9);
    for (const choice of await answers.all())
        await choice.selectOption((await choice.locator('option[value="group"]').count()) ? 'group' : 'yes');
    const section = (name: RegExp) => page.getByRole('group', { name });
    await section(/^1\. /).getByLabel('Did the Individual sign?').selectOption('unable');
    await section(/^1\. /).getByLabel('Reason unable to sign').fill('Physical limitation');
    await section(/^1\. /).getByLabel('Witness name').fill('Taylor Witness');
    await section(/^1\. /).getByLabel('Rights reviewed by').fill('James Wilson');
    await section(/^2\. /).getByLabel('Printed signer name').fill('Jordan Lee');
    await section(/^2\. /).getByLabel('Signature name shown on paper').fill('Jordan Lee');
    await section(/^2\. /).getByLabel('Witness name').fill('Taylor Witness');
    for (const n of [3, 4, 5])
        await page.getByRole('button', { name: `Same signer as section ${n - 1}`, exact: true }).click();
    for (const check of await page.getByLabel(/I checked this section/).all())
        await check.check();
    await page.getByLabel('Signed copy (PDF, PNG, JPEG; up to 4 MB)', { exact: true }).setInputFiles({ name: 'signed-paper.pdf', mimeType: 'application/pdf', buffer: await readFile((await pdf.path())!) });
    await page.getByRole('button', { name: 'File signed packet', exact: true }).click();
    await expect(packets.getByRole('heading', { name: /— filed$/ })).toBeVisible();
    await expect(packets.getByRole('button', { name: 'Download filed signed evidence', exact: true })).toBeVisible();
    await expect(packets.getByText('unable to sign (Physical limitation)', { exact: false })).toBeVisible();
});
