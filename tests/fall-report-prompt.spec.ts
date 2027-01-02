import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T791: a shift note that says a person fell and was hurt asks for an event
 * report. Edits a note in the real form, starts the report from the reminder
 * and submits it, on the desktop chart; on a phone, sets the reminder aside.
 */
test.setTimeout(90_000);
test.use({ actionTimeout: 10_000 });

const FALL = "She fell in the bathroom and has a bruise on her knee.";

async function signIn(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function openPlanOnPhone(page: Page) {
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Willow House/ }).first().click();
  await page.getByRole("button", { name: /ISP Data/ }).first().click();
  await page.getByRole("button", { name: /Harper Soto/ }).click();
  await page.getByRole("button", { name: /2026 ISP — Safety and daily living/ }).click();
}

/** A note saves only with a signature on file; the phone's entry form offers to add one. */
async function addSignature(page: Page) {
  await page.getByRole("button", { name: "Create entry" }).click();
  await page.getByRole("button", { name: "Add your signature" }).click();
  await page.getByRole("tablist", { name: "Your signature" }).getByRole("tab", { name: "Type" }).click();
  await page.getByRole("tablist", { name: "Your initials" }).getByRole("tab", { name: "Type" }).click();
  await page.locator(".sig-consent input").check();
  await page.getByRole("button", { name: "Adopt signature" }).click();
  await expect(page.getByText(/Signature on file/)).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
}

const reminder = (page: Page) => page.getByRole("region", { name: "Event reports needed" });

async function expectFits(page: Page) {
  const bad = await reminder(page).evaluate((box) =>
    [...box.querySelectorAll("a, button, textarea")].flatMap((el) => {
      const r = el.getBoundingClientRect();
      return r.height >= 47.5 && r.left >= 0 && r.right <= document.documentElement.clientWidth ? [] : [`${el.textContent} ${r.width}x${r.height}`];
    }));
  expect(bad).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test("desktop: the fall asks for a report, and submitting it closes the reminder", async ({ page }, testInfo) => {
  await signIn(page, 390);
  await openPlanOnPhone(page);
  await addSignature(page);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Harper Soto/ }).first().click();
  const card = page.locator(".isp-note-card").first();
  await card.getByRole("button", { name: "Edit" }).click();
  await expect(reminder(page)).toHaveCount(0);
  await page.getByLabel("Progress note").fill(FALL);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(reminder(page)).toContainText("Event report needed");
  await expect(reminder(page).getByRole("link", { name: "Start event report" }), "seen without scrolling").toBeInViewport({ ratio: 1 });
  await expect(reminder(page)).toContainText("Harper Soto");
  await expectFits(page);
  await reminder(page).screenshot({ path: testInfo.outputPath("card-desktop.png") });

  await reminder(page).getByRole("link", { name: "Start event report" }).click();
  const form = page.locator(".ger-form");
  await expect(form.getByLabel("Event type")).toHaveValue("Fall");
  await expect(form.getByLabel("What happened")).toHaveValue("");
  await page.screenshot({ path: testInfo.outputPath("form-desktop.png") });
  await form.getByLabel("What happened").fill("Slipped on a wet floor.");
  const answer = (question: string, option: string) => form.getByRole("group", { name: question }).getByRole("radio", { name: option, exact: true }).check();
  await answer("Did anyone see the fall?", "No, they were found");
  await answer("Were they hurt?", "Yes");
  await form.getByLabel("What is the injury?").fill("Bruise");
  await form.getByLabel("Where on the body?").fill("Knee");
  await answer("Did they hit their head?", "No");
  await answer("Were vital signs checked?", "No");
  await form.getByLabel("Why were vital signs not checked?").fill("She refused");
  await answer("Was a nurse or doctor told?", "No");
  await answer("Was the guardian or family told?", "No guardian or family");
  await form.getByLabel(/Electronic signature/).fill("Sarah Mitchell");
  await form.getByRole("button", { name: "Save and submit" }).click();
  await expect(page.getByText("This fall has an event report").or(page.locator(".ger-detail"))).toBeVisible();
  await page.getByRole("button", { name: /^All event reports at/ }).click();
  await expect(page.getByRole("button", { name: "New report" })).toBeVisible();
  await expect(reminder(page)).toHaveCount(0);
});

test("phone: the reminder is set aside only with a reason, and its link opens the form", async ({ page }, testInfo) => {
  await signIn(page, 390);
  await openPlanOnPhone(page);
  await addSignature(page);
  await page.locator(".msh-day-group .msh-row").first().click();
  await page.getByRole("button", { name: "Edit entry" }).click();
  await page.getByLabel(/^What the person did/).fill(FALL);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(reminder(page)).toContainText("Event report needed");
  await expect(reminder(page).getByRole("link", { name: "Start event report" }), "seen without scrolling").toBeInViewport({ ratio: 1 });
  await expectFits(page);
  await page.screenshot({ path: testInfo.outputPath("card-phone.png") });

  await reminder(page).getByRole("link", { name: "Start event report" }).click();
  await expect(page.locator(".ger-form").getByLabel("Event type")).toHaveValue("Fall");
  await page.screenshot({ path: testInfo.outputPath("form-phone.png") });
  await page.goBack();
  await page.getByRole("button", { name: /Harper Soto/ }).click();

  await reminder(page).getByRole("button", { name: "No report needed" }).click();
  await expect(reminder(page).getByRole("button", { name: "Save reason" })).toBeDisabled();
  await reminder(page).getByLabel("Why is no report needed?").fill("Old bruise, no fall today");
  await expectFits(page);
  await page.screenshot({ path: testInfo.outputPath("reason-phone.png") });
  await reminder(page).getByRole("button", { name: "Save reason" }).click();
  await expect(reminder(page)).toHaveCount(0);
});
