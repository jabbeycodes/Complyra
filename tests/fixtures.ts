import { test as base, expect, type Locator, type Page } from "@playwright/test";
export { expect } from "@playwright/test";
export type { Page } from "@playwright/test";

// The fictional seed is a September snapshot. Keep calendar assertions stable
// while allowing real timers and asynchronous actions to run normally.
// The instant is pinned with an explicit Central offset: the product judges
// doses on the America/Chicago agency clock, and a timezone-naive string is
// parsed in the host's local timezone (on a UTC host noon becomes 07:00 CDT
// and morning doses are still inside their window instead of overdue).
const SAMPLE_DATE = "2026-09-12T12:00:00-05:00";
export const test = base.extend<{ sampleDate: void }>({
  sampleDate: [async ({ page }, use) => {
    await page.clock.setFixedTime(new Date(SAMPLE_DATE));
    await use();
  }, { auto: true }],
});

/**
 * The sample date for tests that need the browser's real navigation entries.
 *
 * `page.clock` replaces `performance` along with `Date`, and the app reads from
 * `performance` whether a page was reloaded or reached with Back. A test about
 * reload or Back therefore uses Playwright's own `test`, on the live clock. If
 * it also reads a day or a week, call this before the first `goto`: only `Date`
 * is fixed, in every page of the context, so midnight cannot pass mid-test.
 */
export async function fixDateOnly(page: Page, at = SAMPLE_DATE) {
  await page.context().addInitScript((now) => {
    window.Date = new Proxy(Date, {
      construct: (target, args, self) => Reflect.construct(target, args.length ? args : [now], self),
      apply: (target) => new target(now).toString(),
      get: (target, key, self) => (key === "now" ? () => now : Reflect.get(target, key, self)),
    });
  }, new Date(at).getTime());
}

/**
 * Mobile shell: open the MAR's person picker from the home screen.
 *
 * Medications live UNDER Health on mobile (founder directive 2026-10-31,
 * PR #189): the home screen's Medications entry opens Health, and Health's
 * "Medications — Pass meds and record doses" row opens the MAR. Specs
 * written before that change clicked Medications once and expected the
 * picker; this helper takes the current route and tolerates either.
 */
export async function openMobileMar(page: Page) {
  const picker = page.getByText("Pick the person whose medications");
  const healthRow = page.getByRole("button", { name: /Pass meds and record doses/ });
  await page.getByRole("button", { name: /Medications/ }).first().click();
  await healthRow.or(picker).first().waitFor();
  if (await healthRow.isVisible()) await healthRow.click();
  await expect(picker).toBeVisible();
}

/**
 * Phone sign-in lands on the home picker (several homes) or straight in the
 * shell home (one home). Waits for whichever comes and says if it is the
 * picker. Waiting on the picker alone costs its whole timeout, every run,
 * for people who have one home.
 */
export async function homePickerShown(page: Page): Promise<boolean> {
  const picker = page.getByText("Select your home");
  await picker
    .or(page.getByRole("heading", { name: /Today at/ }))
    .first()
    .waitFor({ timeout: 30_000 });
  return picker.isVisible();
}

/**
 * The Employee Hub's sections on a phone (T754): one button naming the open
 * section, and a sheet listing them all.
 */
export const hubSection = (page: Page) => page.locator(".hub-section-nav .section-picker-current strong");
export async function openHubSection(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Employee Hub sections" }).getByRole("button").click();
  await page.getByRole("dialog", { name: "Employee Hub sections" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(hubSection(page)).toHaveText(name);
}

/**
 * Change the demo's saved database, then reload into it.
 *
 * The page on screen keeps its own copy in memory and writes the whole of it
 * back whenever anything saves: messages and reminder sweeps go on saving for
 * a while after sign-in. An edit written to storage from that page is lost if
 * one of those saves lands before the reload. So the edit is made as the next
 * page starts: the old page is gone, and the app has not read the store yet.
 *
 * `edit` runs in the browser: it can use `arg` and nothing else from the spec.
 * What it returns comes back; an edit that throws or never ran fails the test.
 */
type DemoDb = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export async function reloadWithDemoEdit<Arg, Result>(
  page: Page,
  edit: (db: DemoDb, arg: Arg, saved: { sessionUserId: string | null }) => Result,
  arg?: Arg,
): Promise<Result> {
  const mark = `demo-edit-${Date.now()}-${Math.random()}`;
  // An init script runs in every frame and load until disposed; the mark keeps it to one.
  const script = await page.addInitScript({
    content: `(() => {
      const mark = ${JSON.stringify(mark)}, key = "complyra-v2-meta";
      if (window !== window.top || sessionStorage.getItem(mark)) return;
      try {
        const saved = JSON.parse(localStorage.getItem(key));
        const result = (${edit.toString()})(saved.db, ${JSON.stringify(arg) ?? "undefined"}, saved);
        localStorage.setItem(key, JSON.stringify(saved));
        sessionStorage.setItem(mark, JSON.stringify({ result }));
      } catch (error) {
        sessionStorage.setItem(mark, JSON.stringify({ error: String(error) }));
      }
    })()`,
  });
  await page.reload();
  await script.dispose();
  const outcome = JSON.parse((await page.evaluate((key) => sessionStorage.getItem(key), mark)) ?? '{"error":"the edit did not run"}');
  if (outcome.error) throw new Error(`Demo edit: ${outcome.error}`);
  return outcome.result as Result;
}

/**
 * T797: a visit can be completed from its own day on. The seeded visits are
 * days ahead of the fixed clock, so specs about completing one first correct
 * its date to today, as staff do when a visit happened early.
 */
export async function moveVisitToToday(scope: Page | Locator, visit?: Locator) {
  const upload = scope.getByRole("button", { name: "Upload consultation form" });
  const page = "page" in scope ? scope.page() : scope;
  const card = visit ?? scope.locator(".appointment-card")
    .filter({ has: page.getByRole("button", { name: "Upload consultation form" }) }).first();
  await expect(card.getByRole("button", { name: "Upload consultation form" })).toBeDisabled();
  await expect(card).toContainText("It can be completed from that day");
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  const form = scope.locator("form.appointment-form");
  await form.getByLabel("Date", { exact: true }).fill("2026-09-12");
  await form.getByRole("button", { name: /^Save/ }).click();
  await expect(form).toHaveCount(0);
  await expect(upload.first()).toBeEnabled();
}
