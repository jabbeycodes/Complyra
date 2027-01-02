import { test, expect, type Locator, type Page } from "./fixtures";

/**
 * X6 to X10, end to end on a phone: what a person saves is what the next
 * screen says, without a reload. The parts each have their own tests; these
 * follow one save to where someone else would look for it (the Activity log,
 * the balance, History, Overview). Demo sign-ins only.
 */
test.setTimeout(120_000);
const AGENCY = "00000000-0000-4000-8000-000000000001";
const CEDAR = "00000000-0000-4000-8000-000000000011";
const MANAGER = "00000000-0000-4000-8000-000000000201";
const ELLIS = "plans/00000000-0000-4000-8000-000000000101";
const HR_KEY = "complyrer.hr.v1";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/journey-${name}.png` });
const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);

async function signIn(page: Page, width: number, username = "sarah.mitchell") {
  await page.setViewportSize({ width, height: 780 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".msh-main").first()).toBeVisible({ timeout: 30_000 });
  // Gone after a reload, so a journey that ends with it never had one.
  await page.evaluate(() => void ((window as { sameLoad?: boolean }).sameLoad = true));
}
const neverReloaded = async (page: Page) =>
  expect(await page.evaluate(() => (window as { sameLoad?: boolean }).sameLoad), "no reload").toBe(true);
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "no sideways scroll").toBeLessThanOrEqual(0);

/** One week of drafts (Sep 13 to 19, 2026) that are clear to publish: nobody is on them yet. */
async function seedDrafts(page: Page, days: string[]) {
  await page.addInitScript(
    ({ key, agency, manager, cedar, days }) => {
      localStorage.setItem(`complyrer.mobileSite.${manager}`, cedar);
      if (localStorage.getItem(key)) return;
      const lists = ["punches", "corrections", "periods", "approvals", "documents", "acks", "timeOff", "timeOffEvents", "requirements",
        "patterns", "policies", "ledger", "swaps", "kioskTokens", "credentials", "missedReports", "remoteGrants"];
      const seeded = ["staffing", "demoHub", "demoAccountability", "demoReadiness", "demoBinder", "demoPerformance"];
      localStorage.setItem(key, JSON.stringify({ [agency]: { [manager]: {
        ...Object.fromEntries(lists.map((name) => [name, []])),
        ...Object.fromEntries(seeded.map((name) => [`${name}Seeded`, true])),
        overtimeRules: null, punchRules: null,
        shifts: days.map((day, i) => ({
          id: `draft-${i}`, agencyId: agency, siteId: cedar, staffId: null, title: "Coverage", status: "scheduled", notes: null,
          createdBy: manager, startsAt: `${day}T12:00:00.000Z`, endsAt: `${day}T20:00:00.000Z`,
        })),
      } } }));
    },
    { key: HR_KEY, agency: AGENCY, manager: MANAGER, cedar: CEDAR, days },
  );
}

/** The Activity log, by its own search, so an older entry cannot stand in for a new one. */
async function logged(page: Page, text: RegExp, times: number) {
  await go(page, "activity");
  await expect(page.getByLabel("Search activity")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(text)).toHaveCount(times);
}

for (const width of [320, 360, 390]) {
  test(`${width}px: a shift added, a draft published and a posting each reach the Activity log once`, async ({ page }) => {
    await seedDrafts(page, ["2026-09-15"]);
    await signIn(page, width);

    // Added and saved on the phone's own schedule.
    await go(page, "scheduling");
    await page.getByRole("button", { name: /Next week/ }).click();
    await page.getByRole("button", { name: "Assign a shift", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: /^Assign a shift/ });
    await sheet.getByRole("combobox", { name: "Day" }).click();
    await page.getByRole("option", { name: /Sep(tember)? 17/ }).click();
    await sheet.getByRole("combobox", { name: "Who is working" }).click();
    await page.getByRole("option", { name: /Alex Morgan/ }).first().click();
    await expect(sheet.getByText(/this week with this shift/)).toBeVisible({ timeout: 30_000 });
    const reason = sheet.getByLabel(/^Reason/);
    if (await reason.isVisible()) await reason.fill("Working beside a senior staff member");
    await sheet.getByRole("button", { name: "Save shift" }).click();
    await expect(page.getByText(/^Saved and published:/)).toBeVisible();
    await expect(page.locator(".msh-sched-card").filter({ hasText: "Alex Morgan" })).toHaveCount(1);
    await logged(page, /^Shift added: .*Sep(tember)? 17.* at Cedar House for Alex Morgan$/, 1);

    // Published from Team Schedule.
    await go(page, "hub/team-schedule");
    const team = page.getByRole("region", { name: "Team schedule", exact: true });
    await team.getByRole("button", { name: "Next week" }).click();
    await team.getByRole("button", { name: "Review and publish 1 draft" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Publish 1 shift/ }).click();
    await expect(team.getByRole("status").filter({ hasText: "Published 1 shift." })).toBeVisible();
    await expect(team.getByRole("alert")).toHaveCount(0);
    await logged(page, /^Shift published: .*Sep(tember)? 15.* at Cedar House \(open shift\)$/, 1);

    // Posted for staff to take.
    await go(page, "hub/open-shifts");
    await page.getByRole("button", { name: "Post coverage" }).click();
    const form = page.getByRole("group", { name: "Post coverage" });
    await form.getByLabel("Name").fill("Friday evening");
    const site = form.getByRole("combobox", { name: "Program site" });
    await site.click();
    await page.getByRole("option", { name: "Cedar House" }).click();
    await form.getByLabel("Date").fill("2026-09-18");
    await form.getByRole("button", { name: "Post shift" }).click();
    await expect(form).toHaveCount(0);
    await logged(page, /^Open shift posted: .*Sep(tember)? 18.* at Cedar House$/, 1);

    // One entry per change, and nothing logged twice under another name.
    await expect(page.getByText(/^Shift (added|published|changed): /)).toHaveCount(2);
    await fits(page);
    await shot(page, `activity-${width}`);
    await neverReloaded(page);
  });
}

/** From here on, this browser refuses to store a schedule with more than `allowed` published shifts. */
const refusePublishing = (page: Page, allowed: number) =>
  page.evaluate(({ key, allowed }) => {
    const store = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key && value.split('"status":"published"').length - 1 > allowed) throw new DOMException("Full", "QuotaExceededError");
      return store.call(this, name, value);
    };
  }, { key: HR_KEY, allowed });

for (const { width, allowed } of [{ width: 320, allowed: 0 }, { width: 390, allowed: 1 }]) {
  test(`${width}px: Team Schedule says ${allowed} of 2 published when the rest are refused, and why`, async ({ page }) => {
    await seedDrafts(page, ["2026-09-15", "2026-09-16"]);
    await signIn(page, width);
    await go(page, "hub/team-schedule");
    const team = page.getByRole("region", { name: "Team schedule", exact: true });
    await team.getByRole("button", { name: "Next week" }).click();
    await team.getByRole("button", { name: "Review and publish 2 drafts" }).click();
    await refusePublishing(page, allowed);
    await page.getByRole("dialog").getByRole("button", { name: /^Publish 2 shifts/ }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const alert = team.getByRole("alert");
    await expect(alert).toContainText("Not saved: the schedule could not be stored in this browser");
    await expect(team.getByText(/Published 0/)).toHaveCount(0);
    if (allowed) {
      await expect(team.getByRole("status").filter({ hasText: "Published 1 shift." })).toContainText(
        "1 shift could not be published and stays a draft; the reason is shown above.",
      );
    } else {
      await expect(alert).toContainText("Nothing was published. 2 shifts could not be published and stay drafts.");
      await expect(team.locator(".sched-saved")).toHaveCount(0);
    }
    const left = 2 - allowed;
    await expect(team.getByRole("button", { name: `Review and publish ${left} draft${left === 1 ? "" : "s"}` })).toBeVisible();
    // Publishing one refreshes the whole workspace; the refusal is still there after it.
    await page.waitForLoadState("networkidle");
    await expect(alert).toContainText("could not be stored");
    await alert.scrollIntoViewIfNeeded();
    await fits(page);
    await shot(page, `team-refused-${allowed}-of-2-${width}`);
    await logged(page, /^Shift published: /, allowed);
  });
}

async function openEllis(page: Page) {
  await go(page, ELLIS);
  const chart = page.locator(".individual-chart");
  await expect(chart.getByRole("heading", { name: "Trackers and logs" })).toBeVisible({ timeout: 30_000 });
  return chart;
}

for (const width of [320, 390]) {
  test(`${width}px: correcting a weight moves the change, and History keeps what was first written`, async ({ page }) => {
    await signIn(page, width);
    const chart = await openEllis(page);
    const widget = chart.locator(".health-track-widget");
    const tab = (name: string) => chart.getByRole("tablist", { name: "Health trackers" }).getByRole("tab", { name, exact: true });
    const record = async (weight: string, time: string) => {
      await widget.getByLabel("Weight (lb)").fill(weight);
      await widget.getByLabel("Time", { exact: true }).fill(time);
      await widget.getByRole("button", { name: "Add record" }).click();
      await expect(widget.getByRole("status")).toContainText("Saved:");
    };
    const correct = async (weight: string, why: string) => {
      await widget.locator(".health-entry").first().getByRole("button", { name: "Edit", exact: true }).click();
      const edit = widget.getByRole("form", { name: "Edit health record" });
      await edit.getByLabel("Weight (lb)").fill(weight);
      // No reason, no change.
      await edit.getByRole("button", { name: "Save changes" }).click();
      await expect(edit).toBeVisible();
      await edit.getByLabel("Reason for the change").fill(why);
      await edit.getByRole("button", { name: "Save changes" }).click();
      await expect(widget.getByRole("status")).toContainText("The earlier version and your reason are kept in History.");
    };

    await tab("Vitals").click();
    await record("152", "07:00");
    await tab("Weight").click();
    await record("154.5", "08:00");
    const trend = widget.getByRole("group", { name: "Weight over time" });
    await expect(trend).toContainText(/154\.5 lb · up 2\.5 lb since/);

    await correct("150", "Read the scale again");
    await expect(trend).toContainText(/150 lb · down 2 lb since/);
    await expect(trend).not.toContainText("154.5 lb");
    // The other side of the change: the weight taken with vitals.
    await tab("Vitals").click();
    await correct("149", "Shoes were on");
    await tab("Weight").click();
    await expect(trend).toContainText(/150 lb · up 1 lb since/);

    const entry = widget.locator(".health-entry").first();
    await entry.getByRole("button", { name: /History/ }).click();
    const line = entry.locator(".health-history-line");
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Weight 154.5 lb");
    await expect(line).toContainText("by Sarah Mitchell — reason: Read the scale again");
    await line.scrollIntoViewIfNeeded();
    await fits(page);
    await shot(page, `weight-history-${width}`);
    await neverReloaded(page);
  });

  test(`${width}px: editing then voiding personal funds moves the balance once each time`, async ({ page }) => {
    await signIn(page, width);
    let card = (await openEllis(page)).locator(".personal-spending");
    const cents = async (where: Locator) => Math.round(Number((await where.innerText()).replace(/[^\d.-]/g, "")) * 100);
    const stat = (name: RegExp) => card.locator(".ps-stat").filter({ hasText: name }).locator(".ps-stat-value");
    const figures = async () => ({ balance: await cents(stat(/Personal funds/)), spent: await cents(stat(/^\s*Spent in/)) });
    const live = card.locator("tr:not(.ps-row-voided)").filter({ hasText: "Spent" }).filter({ has: page.getByRole("button", { name: "Edit" }) });
    await expect(live.first()).toBeVisible();
    const id = await live.first().getAttribute("data-entry-id");
    const amount = await cents(live.first().locator(".ps-num").nth(1));
    const before = await figures();

    // $5.00 more was spent than first written. A double tap is still one correction.
    await live.first().getByRole("button", { name: "Edit", exact: true }).click();
    const form = card.getByRole("region", { name: "Edit entry" });
    await form.getByLabel("Amount").fill(((amount + 500) / 100).toFixed(2));
    await form.getByLabel("Reason for the change").fill("The receipt says more");
    await form.getByRole("button", { name: "Save changes" }).dblclick();
    await expect(card.getByText(/^Entry updated/)).toBeVisible();
    expect(await figures()).toEqual({ balance: before.balance - 500, spent: before.spent + 500 });
    const original = card.locator(`tr[data-entry-id="${id}"]`);
    await expect(original).toHaveClass(/ps-row-voided/);
    await expect(original).toContainText("The receipt says more");
    const replaced = card.locator("tr").filter({ hasText: "Replacement for a voided entry" }).filter({ has: page.getByRole("button", { name: "Void" }) });
    await expect(replaced).toHaveCount(1);
    await shot(page, `funds-edited-${width}`);

    // Voided with nothing in its place: the whole corrected amount comes back, once.
    await replaced.getByRole("button", { name: "Void", exact: true }).click();
    const voiding = card.getByRole("region", { name: "Void entry" });
    await voiding.getByRole("checkbox").uncheck();
    await voiding.getByLabel("Reason for voiding").fill("Not this person's purchase");
    await voiding.getByRole("button", { name: /^Void/ }).click();
    await expect(card.getByText(/^Entry voided\. It stays on the record/)).toBeVisible();
    const after = { balance: before.balance + amount, spent: before.spent - amount };
    expect(await figures()).toEqual(after);
    await fits(page);
    await neverReloaded(page);

    // And that is what was stored.
    await page.reload();
    card = (await openEllis(page)).locator(".personal-spending");
    await expect(card.locator(`tr[data-entry-id="${id}"]`)).toHaveClass(/ps-row-voided/);
    expect(await figures()).toEqual(after);
  });

  test(`${width}px: a consent revoked on the chart lowers Overview at once, and a printed packet says so`, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true }));
    await signIn(page, width);
    const current = async () => {
      await go(page, "overview");
      const line = page.getByText(/^Consents: \d+ of \d+ current/).first();
      await expect(line).toBeVisible({ timeout: 30_000 });
      return Number((await line.innerText()).match(/\d+/)![0]);
    };
    let chart = await openEllis(page);
    const before = await current();
    chart = await openEllis(page);
    const record = chart.locator("#chart-consents");
    const row = record.locator(".consent-table tbody tr").filter({ hasText: "(required)" }).filter({ hasText: "Record revocation" }).first();
    await row.locator("summary").click();
    await row.getByRole("button", { name: "Record revocation" }).first().click();
    await record.getByLabel("Reason").fill("Guardian withdrew permission.");
    await record.locator("form").getByRole("button", { name: "Record revocation" }).click();
    await expect(record.getByLabel("Reason")).toHaveCount(0);
    await expect.poll(current).toBe(before - 1);

    chart = await openEllis(page);
    await chart.getByRole("tab", { name: "Appointments" }).click();
    const visit = chart.locator(".appointment-card").filter({ hasText: "September 22, 2026" });
    const popup = page.waitForEvent("popup");
    await visit.getByRole("button", { name: "Print packet" }).click();
    await popup;
    await expect(visit.getByRole("status")).toContainText("Opened for printing.", { timeout: 60_000 });
    await expect(visit.getByRole("status")).toBeInViewport();
    await expect(visit.getByRole("alert")).toHaveCount(0);
    await fits(page);
    await shot(page, `packet-printed-${width}`);
    await neverReloaded(page);
  });
}

const HARPER = /Harper/;
const DETAILS = "Bring the blood pressure log and lab slip.";
async function openHarper(page: Page) {
  await go(page, "individuals");
  await page.getByRole("button", { name: HARPER }).first().click();
  const health = page.locator(".health-widget");
  await expect(health).toBeVisible({ timeout: 30_000 });
  return { health, card: health.locator(".follow-up-card") };
}

for (const width of [320, 390]) {
  test(`${width}px: a follow-up reopens when its booking is removed or unlinked`, async ({ page }) => {
    await signIn(page, width);
    // The demo's follow-up is already booked.
    const { health, card } = await openHarper(page);
    const tab = (name: string) => health.getByRole("tab", { name }).click();
    const none = "No follow-ups waiting to be booked.";
    const form = health.locator("form.appointment-form");
    const save = async () => {
      await form.getByRole("button", { name: "Save appointment" }).click();
      const anyway = page.getByRole("button", { name: "Save anyway" });
      await expect(async () => {
        if (await anyway.isVisible()) await anyway.click();
        await expect(form).toHaveCount(0, { timeout: 500 });
      }).toPass({ timeout: 20_000 });
    };
    await expect(card).toContainText(none);

    // Removed: it is waiting again.
    await tab("Appointments");
    const booking = health.locator(".appointment-card").filter({ hasText: /Follow-up for the .+ visit/ });
    await expect(booking).toHaveCount(1);
    await booking.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "OK", exact: true }).click();
    // A press is dropped while the question fades, so wait until it has gone.
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await tab("Overview");
    await expect(card).toContainText(DETAILS);

    // A later visit to the same clinic never closes it by itself; linking that visit does.
    const clinic = await card.locator(".follow-up-list strong").first().innerText();
    await tab("Appointments");
    await health.getByRole("button", { name: "New appointment", exact: true }).click();
    await form.getByLabel("Date").fill("2026-12-22");
    await form.getByLabel("Consultant").fill(clinic);
    await save();
    await tab("Overview");
    await expect(card).toContainText(DETAILS);
    const visits = card.getByLabel("Or link a booked visit");
    const label = await visits.locator("option", { hasText: "December 22, 2026" }).textContent();
    await visits.selectOption({ label: label!.trim() });
    await card.getByRole("button", { name: "Link visit" }).click();
    await expect(card).toContainText(none);

    // Unlinked on the visit itself: waiting again, and the visit stays.
    await tab("Appointments");
    const linked = health.locator(".appointment-card").filter({ hasText: "December 22, 2026" });
    await expect(linked).toContainText(/Follow-up for the .+ visit/);
    await linked.getByRole("button", { name: "Edit", exact: true }).click();
    await form.getByRole("button", { name: "Not a follow-up" }).click();
    await save();
    await expect(linked).toHaveCount(1);
    await tab("Overview");
    await expect(card).toContainText(DETAILS);
    await card.scrollIntoViewIfNeeded();
    await fits(page);
    await shot(page, `follow-up-reopened-${width}`);
    await neverReloaded(page);
  });
}
