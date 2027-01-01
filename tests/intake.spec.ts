import { test, expect, homePickerShown, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner").or(page.locator(".topbar"))).toBeVisible({
    timeout: 10_000,
  });
}

test("admin Intake adds an Individual and opens the chart", async ({ page }, testInfo) => {
  const shot = (name: string) =>
    `${process.env.WALKTHROUGH_DIR || testInfo.outputDir}/${name}`;
  await signIn(page);
  await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.getByRole("button", { name: "Add a site" }).click();
  const siteDialog = page.getByRole("dialog", { name: "Add a program site" });
  await siteDialog.getByLabel("Site name").fill("Poplar House");
  await siteDialog.getByLabel("Address").fill("12 Poplar Lane");
  await siteDialog.getByRole("button", { name: "Create site" }).click();
  await expect(page.getByRole("heading", { name: "Poplar House", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Intake", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Intake", exact: true })).toBeVisible();
  await expect(
    page.getByText("Intake creates an Individual and places them on a program site."),
  ).toBeVisible();
  await page.screenshot({ path: shot("intake_page.png") });
  await page.getByRole("tab", { name: /Add by hand/ }).click();
  await page.getByLabel("Legal name").fill("Casey Nguyen");
  await page.getByLabel("Goes by").fill("Casey");
  await page.getByLabel("Date of birth").fill("1993-06-04");
  await page.getByLabel("Program site").selectOption({ label: "Poplar House" });
  await expect(page.getByLabel("Enrollment date (optional)")).toHaveValue(
    "2026-09-12",
  );
  await expect(page.getByText("0 of 2 Individuals")).toBeVisible();
  await fillAdmissionEssentials(page);
  await page.getByRole("button", { name: "Add Individual", exact: true }).click();
  await confirmAdmit(page);
  // The chart title is the h1; the Rights packet section heading also
  // carries the person's name ("… — Rights packet: …").
  await expect(page.getByRole("heading", { name: "Casey Nguyen", exact: true, level: 1 })).toBeVisible();
  // The chart also carries a consent-standing status line (PR #248); the
  // confirmation is the toast. Toasts queue since the UI SDK slice 3
  // migration, so the site-creation toast ("Poplar House is ready…") is
  // still on screen alongside this one — target the expected toast
  // specifically instead of assuming a single toast exists.
  await expect(
    page.locator(".toast").filter({ hasText: "Individual added to Poplar House." }),
  ).toContainText("Individual added to Poplar House.");
  await expect(page.locator(".individual-chart")).toBeVisible();
});

test("Intake blocks a demo house that is already at 2 Individuals", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Intake", exact: true }).click();
  await page.getByRole("tab", { name: /Add by hand/ }).click();
  await page.getByLabel("Program site").selectOption({ label: "Cedar House" });
  await expect(page.getByText("2 of 2 Individuals")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "This site already has 2 Individuals (max 2)." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Individual", exact: true })).toBeDisabled();
});

test("DSP does not see Intake", async ({ page }) => {
  await signIn(page, "alex.morgan");
  await expect(page.getByRole("button", { name: "Intake", exact: true })).toHaveCount(0);
});

test("filed PCSP shows its acknowledgment approval in Intake status without a reload", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const individual = "Test Individual";
  const site = "PCSP Test House";
  await signIn(page);
  const approver = await page.getByRole("button", { name: "Your profile" }).locator("strong").innerText();
  const documentNavigations: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      documentNavigations.push(request.url());
    }
  });

  await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.getByRole("button", { name: "Add a site" }).click();
  const siteForm = page.getByRole("dialog", { name: "Add a program site" });
  await siteForm.getByLabel("Site name").fill(site);
  await siteForm.getByLabel("Address").fill("12 Poplar Lane");
  await siteForm.getByRole("button", { name: "Create site" }).click();
  await expect(page.getByRole("heading", { name: site, exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Intake", exact: true }).click();
  await page.getByRole("tab", { name: /Upload a PCSP/ }).click();
  await page.getByLabel("Legal name").fill(individual);
  await page.getByLabel("Date of birth").fill("1990-01-01");
  await page.getByLabel("Program site").selectOption({ label: site });
  await page.getByLabel("Page count").fill("1");
  await page.getByLabel("Choose PCSP PDF").setInputFiles({
    name: "test-pcsp.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 fictional test plan"),
  });
  const extractWithAi = page.getByRole("checkbox", { name: /Extract requirements with AI/ });
  if (await extractWithAi.isVisible()) await extractWithAi.uncheck();
  await fillAdmissionEssentials(page);
  await page.getByRole("button", { name: "Add Individual and send plan for review" }).click();
  await confirmAdmit(page);

  const intakeStatus = page.getByRole("list", { name: "Intake status" });
  await expect(intakeStatus).toContainText("No PCSP reviewed yet");

  await page.getByRole("button", { name: /^Review queue/ }).click();
  const acknowledgment = page.getByRole("button", { name: `Acknowledge PCSP for ${individual}`, exact: true });
  await acknowledgment.click();
  await page.getByRole("button", { name: "Approve & activate requirement" }).click();
  await page.getByRole("dialog", { name: "Approve this requirement?" })
    .getByRole("button", { name: "Approve & activate", exact: true }).click();
  await expect(page.locator(".toast").filter({ hasText: "Requirement approved and activated." })).toBeVisible();
  await expect(acknowledgment).toHaveCount(0);

  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(individual) }).click();
  await expect(intakeStatus).toContainText(`PCSP reviewed · Approved by ${approver} · Sep 12, 2026, 12:00 PM Central`);
  await expect(intakeStatus).not.toContainText("No PCSP reviewed yet");
  expect(documentNavigations).toHaveLength(0);

  // The approver line is the longest one here: it wraps on a phone, never off the side.
  await page.setViewportSize({ width: 320, height: 844 });
  // The phone view asks for the house first, then opens the chart from People.
  if (await homePickerShown(page)) await page.getByRole("button", { name: new RegExp(site) }).first().click();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "People" }).click();
  await page.getByRole("button", { name: new RegExp(individual) }).first().click();
  await expect(intakeStatus).toContainText(`PCSP reviewed · Approved by ${approver}`);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await intakeStatus.scrollIntoViewIfNeeded();
    const sizes = await intakeStatus.evaluate((list) => ({
      page: document.documentElement.scrollWidth,
      right: Math.max(...[...list.children].map((chip) => chip.getBoundingClientRect().right)),
      clipped: [...list.children].some((chip) => chip.scrollWidth > chip.clientWidth),
    }));
    expect(sizes.page, `page width at ${width}`).toBeLessThanOrEqual(width);
    expect(sizes.right, `chip edge at ${width}`).toBeLessThanOrEqual(width);
    expect(sizes.clipped, `chip text at ${width}`).toBe(false);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR || testInfo.outputDir}/pcsp-approval-${width}.png` });
  }
});
