import { test, expect, homePickerShown, reloadWithDemoEdit, type Page } from "./fixtures";

/**
 * T798, T810, T811, T821: counts that add up, event codes as words, a
 * disabled button that looks disabled, and names and badges shown whole.
 */
test.setTimeout(90_000);

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar, .msh-bell").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" }).waitFor({ timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("Escape");
}
const open = (page: Page, slug: string) => page.evaluate((to) => void (location.hash = `#/${to}`), slug);

/** Give the demo one person with every answer in force and one with a renewal due. */
async function withOneClearAndOneDue(page: Page) {
  await signIn(page);
  await reloadWithDemoEdit(page, (db) => {
    const signed = db.rightsPackets.find((p: { status: string }) => p.status === "signed");
    const model = db.consents[0];
    const people = db.individuals.filter((p: { agencyId: string; status?: string }) => p.agencyId === model.agencyId && p.status !== "discharged").slice(0, 2);
    const wanted = ["service", "medication", "information", "media", "rights", "photograph", "emergency", "outings", "law_enforcement"];
    people.forEach((person: { id: string }, index: number) => {
      db.consents = db.consents.filter((c: { individualId: string }) => c.individualId !== person.id);
      db.consentPackets = (db.consentPackets ?? []).filter((p: { individualId: string }) => p.individualId !== person.id);
      db.rightsPackets = db.rightsPackets.filter((p: { individualId: string }) => p.individualId !== person.id);
      db.rightsPackets.push({ ...structuredClone(signed), id: `t798-r-${index}`, individualId: person.id, packetOn: "2026-08-01" });
      wanted.forEach((typeId: string, n: number) => db.consents.push({
        ...structuredClone(model), id: `t798-${index}-${n}`, individualId: person.id, typeId, supersedesId: null,
        signedOn: "2026-06-01", effectiveOn: "2026-06-01", activatedAt: "2026-06-01T12:00:00Z", activatedBy: model.createdBy,
        reviewOn: index === 1 && n === 0 ? "2026-09-20" : "2027-06-01",
      }));
    });
  });
}

test("T798: the consents header adds up, and says who is in both", async ({ page }) => {
  await withOneClearAndOneDue(page);
  await open(page, "consents");
  const summary = page.locator(".cw-summary");
  await expect(summary).toHaveText("4 Individuals: 1 needs no action, 3 need action. Of those 3, 1 is current today with a renewal or signature due.");
  // The same numbers as the filter beside it, and as the rows it lists.
  await expect(page.getByRole("button", { name: "Needs action 3" })).toBeVisible();
  await expect(page.locator(".cw-row")).toHaveCount(3);
});

test("T798: with nobody clear, the header says all need action, not \"0 need no action\"", async ({ page }) => {
  await signIn(page);
  await open(page, "consents");
  await expect(page.locator(".cw-summary")).toHaveText("4 Individuals: all 4 need action.");
});

test("T798: a direct support professional is not told people need action over packets they cannot see", async ({ page }) => {
  await withOneClearAndOneDue(page);
  await page.evaluate(() => sessionStorage.clear());
  await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await signIn(page, "alex.morgan");
  if (await page.getByRole("button", { name: /Cedar House/ }).first().isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await open(page, "consents");
  await expect(page.locator(".cw-summary")).toHaveText(/^2 Individuals: 1 needs no action, 1 needs action\./);
});

test("T810: activity titles are words, and searching a title finds its entry", async ({ page }) => {
  await signIn(page);
  await open(page, "activity");
  const titles = page.locator(".timeline-row h3");
  await expect(titles.first()).toBeVisible();
  for (const title of await titles.allTextContents()) expect(title).toMatch(/^[A-Z][^_.]*$/);
  await reloadWithDemoEdit(page, (db) => {
    db.audit.push({ ...db.audit[0], id: "t810", action: "candidate.create_candidate", detail: "x", metadata: undefined, createdAt: new Date().toISOString() });
  });
  await open(page, "activity");
  await page.getByLabel("Search activity").fill("candidate added");
  await expect(titles).toHaveText(["Candidate added"]);
});

for (const width of [390, 320]) {
  test(`T811/T821: phone notifications at ${width}px keep one total, and the bell shows whole`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await page.getByRole("button", { name: /Notifications/ }).first().click();
    await expect(page.locator(".msh-notif-count")).toHaveText(/^\d+ unread$/);
    const lines = await page.locator(".msh-notif-day .msh-status-text").allTextContents();
    expect(lines.filter((line) => /(^|· )\d+ of \d+ ·/.test(line))).toEqual([]);
    expect(lines.some((line) => /^All \d+ unread/.test(line))).toBe(true);
    expect(await covered(page, ".msh-bell svg", ".msh-bell-badge")).toBeLessThanOrEqual(3);
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

/** How far the badge reaches over the bell's own box, in px (0 when clear). */
const covered = (page: Page, bell: string, badge: string) =>
  page.evaluate(([b, c]) => {
    const glyph = document.querySelector(b)!.getBoundingClientRect(), dot = document.querySelector(c)!.getBoundingClientRect();
    return Math.max(0, Math.min(glyph.right - dot.left, dot.bottom - glyph.top));
  }, [bell, badge]);

test("T811: a report's Print, Preview and Download look off while there is nothing to print", async ({ page }) => {
  await signIn(page);
  await open(page, "reports");
  const card = page.locator("article", { has: page.locator(".report-card-actions button:disabled") }).first();
  const print = card.getByRole("button", { name: "Print", exact: true });
  await expect(print).toBeDisabled();
  const look = () => print.evaluate((button) => {
    const style = getComputedStyle(button);
    return { background: style.backgroundColor, opacity: style.opacity, shadow: style.boxShadow };
  });
  const flat = { background: "rgb(230, 221, 208)", opacity: "1", shadow: "none" };
  await expect.poll(look).toEqual(flat);
  await print.hover({ force: true });
  await expect.poll(look).toEqual(flat);
  const enabled = page.locator(".report-card-actions button:enabled", { hasText: "Print" }).first();
  expect(await enabled.evaluate((button) => getComputedStyle(button).backgroundColor)).toBe("rgb(255, 255, 255)");
});

for (const width of [1920, 1100]) {
  test(`T821: sidebar names are whole and the bell clear at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1050 });
    await signIn(page);
    await expect(page.locator(".notif-badge")).toBeVisible();
    // A real agency's name is longer than the demo's.
    await page.evaluate(() => {
      document.querySelector(".agency-picker strong")!.textContent = "Northstar Residential Support Services";
      document.querySelector(".profile strong")!.textContent = "Christopher Weatherington-Montgomery";
    });
    const cut = await page.locator(".sidebar").evaluate((bar) =>
      [...bar.querySelectorAll<HTMLElement>(".nav-item > span, .nav-label, .agency-picker strong, .agency-picker small, .profile strong, .profile small")]
        .filter((el) => !el.classList.contains("nav-count") && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.innerText));
    expect(cut).toEqual([]);
    // A name on several lines grows its card; it does not spill out of it.
    for (const card of [".agency-picker", ".profile"]) {
      const spill = await page.locator(card).evaluate((box) => {
        const outer = box.getBoundingClientRect(), text = box.querySelector("span:nth-child(2)")!.getBoundingClientRect();
        return Math.max(outer.top - text.top, text.bottom - outer.bottom);
      });
      expect(spill, card).toBeLessThanOrEqual(0);
    }
    expect(await covered(page, ".notif-bell svg", ".notif-badge")).toBeLessThanOrEqual(3);
  });
}

test("T821: Save as new version in Settings has light words on its green button", async ({ page }) => {
  await signIn(page);
  await open(page, "settings");
  const save = page.getByRole("button", { name: "Save as new version" });
  await expect(save).toBeAttached();
  await expect.poll(() => save.evaluate((button) => getComputedStyle(button).color)).toBe("rgb(255, 255, 255)");
});
