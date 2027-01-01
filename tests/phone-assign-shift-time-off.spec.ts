import { test, expect, type Page } from "./fixtures";

/**
 * Sim cycle, 2026-12-23. A manager could not start a new assignment from the
 * phone's Scheduling, and the time-off form's buttons sat behind the bottom
 * navigation while a request over the balance said nothing about being refused.
 */
test.setTimeout(90_000);

const SIZES = [[390, 844], [390, 667], [360, 568]] as const;

async function toMore(page: Page, tile: RegExp, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: tile }).click();
}

const assignButton = (page: Page) => page.getByRole("button", { name: "Assign a shift", exact: true });
const sheet = (page: Page) => page.getByRole("dialog", { name: /^Assign a shift/ });

async function choose(page: Page, label: string, option: string | RegExp) {
  await sheet(page).getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).first().click();
}

/** A week with nothing on it, which is where the simulator got stuck. */
async function toEmptyWeek(page: Page) {
  await expect(page.locator(".msh-week-houses")).toBeVisible();
  for (let i = 0; i < 4; i += 1) {
    await page.getByRole("button", { name: /Next week/ }).click();
  }
  await expect(page.locator(".msh-week-houses")).toContainText("Cedar House: no shifts this week.");
}

/** Fill a written reason when the person's checks ask for one, then save. */
async function save(page: Page) {
  const button = sheet(page).getByRole("button", { name: "Save shift" });
  await expect(sheet(page).getByText(/this week with this shift/)).toBeVisible({ timeout: 30_000 });
  const reason = sheet(page).getByLabel(/^Reason/);
  if (await reason.isVisible()) {
    await expect(button).toBeDisabled();
    await reason.fill("Working beside a senior staff member");
  }
  await expect(button).toBeEnabled();
  await button.click();
}

for (const [width, height] of SIZES) {
  test(`a manager assigns a new shift on an empty week at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await toMore(page, /^Scheduling/);
    await toEmptyWeek(page);
    await expect(assignButton(page)).toBeInViewport();
    expect((await assignButton(page).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await assignButton(page).click();

    const saveButton = sheet(page).getByRole("button", { name: "Save shift" });
    await expect(saveButton).toBeDisabled();
    // Every control in the sheet is finger-sized and inside the screen.
    const boxes = await sheet(page).locator("button:visible, input:visible").evaluateAll((els) =>
      els.map((el) => {
        const { height, left, right } = el.getBoundingClientRect();
        return { name: el.getAttribute("aria-label") || el.textContent, height: Math.round(height), left, right };
      }),
    );
    for (const box of boxes) {
      expect(box.height, `${box.name}`).toBeGreaterThanOrEqual(48);
      expect(box.left, `${box.name}`).toBeGreaterThanOrEqual(0);
      expect(box.right, `${box.name}`).toBeLessThanOrEqual(width);
    }

    await sheet(page).getByRole("button", { name: "Use evening hours" }).click();
    await sheet(page).getByRole("combobox", { name: "Who is working" }).click();
    for (const option of await page.getByRole("option").all())
      expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await page.getByRole("option", { name: "Choose a person" }).click();
    await choose(page, "Who is working", /Direct support/);
    await save(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByText(/^Saved and published:/)).toBeVisible();
    const card = page.locator(".msh-sched-card");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Coverage");

    // Change and Cancel shift work on the new shift as on any other.
    await card.getByRole("button", { name: "Change" }).click();
    await page.getByRole("dialog", { name: "Change who is on this shift" }).getByRole("button", { name: "Cancel" }).click();
    await card.getByRole("button", { name: "Cancel shift" }).click();
    await page.getByRole("button", { name: /Yes, cancel/ }).click();
    await expect(card).toHaveCount(0);
  });
}

test("one person cannot be put on two shifts at once from the phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toMore(page, /^Scheduling/);
  await toEmptyWeek(page);
  const day = async (index: number) => {
    await sheet(page).getByRole("combobox", { name: "Day" }).click();
    await page.getByRole("option").nth(index).click();
  };
  await assignButton(page).click();
  await choose(page, "Who is working", /Alex Morgan/);
  await save(page);
  await expect(page.locator(".msh-sched-card")).toHaveCount(1);

  // Still listed, with the shift they are on, and not pickable.
  await assignButton(page).click();
  await sheet(page).getByRole("combobox", { name: "Who is working" }).click();
  const taken = page.getByRole("option", { name: /Alex Morgan.*Already on/ });
  await expect(taken).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("option", { name: "Choose a person" }).click();

  // Picked on a day they are free, then moved onto the day they are not.
  await day(2);
  await choose(page, "Who is working", /Alex Morgan/);
  await day(0);
  await expect(sheet(page).getByText(/One person cannot work two shifts at once/)).toBeVisible();
  await expect(sheet(page).getByLabel(/^Reason/)).toHaveCount(0);
  await expect(sheet(page).getByRole("button", { name: "Save shift" })).toBeDisabled();
  await day(2);
  await save(page);
  await expect(page.locator(".msh-sched-card")).toHaveCount(2);
});

/** Whether the bottom navigation covers any part of the form's two buttons. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const nav = document.querySelector(".msh-bottomnav, .msh-bottomnav-remnant")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("form.msh-record-card .msh-form-actions button")]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.bottom > nav.top || box.top < 0 || box.height < 48;
      })
      .map((el) => el.textContent);
  });

for (const [width, height] of SIZES) {
  test(`time off: Cancel and Submit stay above the navigation at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await toMore(page, /My Hub/);
    await page.getByRole("button", { name: /Time off/i }).first().click();
    await page.getByRole("button", { name: "Request time off" }).click();
    const form = page.locator("form.msh-record-card");
    await expect(form).toBeVisible();
    // From the form filling the screen to its end, at every scroll place.
    const [from, to] = await form.evaluate((el) => {
      const top = el.getBoundingClientRect().top + scrollY;
      return [Math.max(0, top - 160), top + el.clientHeight - innerHeight / 2];
    });
    for (let y = from; y <= Math.max(from, to); y += 80) {
      await page.evaluate(async (top) => {
        window.scrollTo({ top, behavior: "instant" });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, y);
      expect(await covered(page), `scrolled to ${y}`).toEqual([]);
    }
    // A field in use is not behind the held row.
    const reason = form.getByLabel("Reason");
    await reason.focus();
    const field = (await reason.boundingBox())!;
    const row = (await form.locator(".msh-form-actions").boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual(row.y + 1);
  });
}

test("time off over the balance cannot be sent, and a refused request is said in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toMore(page, /My Hub/);
  await page.getByRole("button", { name: /Time off/i }).first().click();
  const open = page.getByRole("button", { name: "Request time off" });
  await open.click();
  const form = page.locator("form.msh-record-card");
  const warning = form.getByText(/This is more than your available Earned Time Off/);
  const submit = form.getByRole("button", { name: "Submit request" });
  const fillFortnight = async (each: string) => {
    await form.getByLabel("Last day").fill("2026-09-25");
    for (const hours of await form.getByLabel(/^Hours on/).all()) await hours.fill(each);
  };
  // Twenty-four hours a day for two weeks is past any seeded balance (T813).
  await fillFortnight("24");
  await expect(warning).toContainText("so it can't be sent");
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAccessibleDescription(/ask a manager to adjust your balance/);
  await form.getByLabel("Reason").press("Enter");
  await expect(page.getByText("Request submitted")).toHaveCount(0);

  // Unpaid time draws on no balance: no warning, and it is sent.
  const unpaid = async () => {
    await form.getByRole("combobox", { name: "Type" }).click();
    await page.getByRole("option", { name: "Unpaid" }).click();
    await expect(warning).toHaveCount(0);
  };
  await unpaid();
  await submit.click();
  await expect(page.getByText("Request submitted")).toBeVisible();

  // The same request again is refused by the store. Sent from the top of the
  // form, the refusal still comes into view, clear of the held row.
  await open.click();
  await fillFortnight("24");
  await unpaid();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await submit.click();
  const refusal = form.getByRole("alert");
  await expect(refusal).toContainText(/matching pending time-off request/i);
  await expect(refusal).toBeInViewport({ ratio: 1 });
  const said = (await refusal.boundingBox())!;
  expect(said.y + said.height).toBeLessThanOrEqual((await form.locator(".msh-form-actions").boundingBox())!.y + 1);
});
