import { test, expect, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

// A 1200×800 JPEG, so the square crop is exercised.
async function picture(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2f6b4f";
    context.fillRect(0, 0, 1200, 800);
    context.fillStyle = "#f3d0b5";
    context.beginPath();
    context.arc(600, 400, 260, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  return { name: "face.jpg", mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") };
}

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("intake saves a photo; the chart can change and remove it", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page);
  await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page.getByRole("button", { name: "Add a site" }).click();
  const site = page.getByRole("dialog", { name: "Add a program site" });
  await site.getByLabel("Site name").fill("Poplar House");
  await site.getByLabel("Address").fill("12 Poplar Lane");
  await site.getByRole("button", { name: "Create site" }).click();
  await page.getByRole("button", { name: "Intake", exact: true }).click();
  await page.getByRole("tab", { name: /Add by hand/ }).click();

  await page.getByLabel("Choose a photo").setInputFiles({ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("no") });
  await expect(page.locator(".photo-editor .inline-error")).toContainText("can't be opened");
  await page.getByLabel("Choose a photo").setInputFiles(await picture(page));
  await expect(page.getByRole("img", { name: "Photo preview" })).toBeVisible();
  await page.getByRole("button", { name: "Rotate" }).click();
  await page.screenshot({ path: testInfo.outputPath("intake.png") });
  await page.getByLabel("Legal name").fill("Casey Nguyen");
  await page.getByLabel("Date of birth").fill("1993-06-04");
  await page.getByLabel("Program site").selectOption({ label: "Poplar House" });
  await fillAdmissionEssentials(page);
  await page.getByRole("button", { name: "Add Individual", exact: true }).click();
  await confirmAdmit(page);

  const photo = page.getByRole("img", { name: "Photo of Casey Nguyen" });
  await expect(photo).toBeVisible();
  // Stored as a small square, not the 1200×800 original.
  expect(
    await photo.locator("img").evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
  ).toEqual([640, 640]);
  await expect(page.locator(".mar-person img")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("chart.png") });

  // The saved photo survives a reload.
  await page.reload();
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.getByRole("button", { name: /Casey Nguyen/ }).first().click();
  await expect(photo.locator("img")).toBeVisible();

  await page.getByRole("button", { name: "Change photo" }).click();
  const dialog = page.getByRole("dialog", { name: "Photo of Casey Nguyen" });
  await expect(dialog.getByText("Photograph consent is not on file")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save photo" })).toBeDisabled();
  await dialog.getByLabel("Choose a photo").setInputFiles(await picture(page));
  await dialog.getByRole("button", { name: "Save photo" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Change photo" }).click();
  await dialog.getByText("Photo history").click();
  await expect(dialog.getByText(/Replaced by a newer photo/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("dialog.png") });
  await dialog.getByRole("button", { name: "Remove photo" }).click();
  await dialog.getByLabel("Why is it being removed?").fill("Wrong person");
  await dialog.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByRole("img", { name: "No photo of Casey Nguyen" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a DSP sees the photo but cannot change it", async ({ page }) => {
  await signIn(page, "alex.morgan");
  await page.getByRole("button", { name: "Individuals", exact: true }).click();
  await page.locator(".person-card").first().click();
  await expect(page.getByRole("img", { name: /^No photo of/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /(Add|Change) photo/ })).toHaveCount(0);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("people without a photo show initials, and intake fits", async ({ page }, testInfo) => {
    await signIn(page, "sarah.mitchell");
    await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await page.getByRole("button", { name: "People", exact: true }).click();
    await expect(page.locator(".msh-avatar-initials").first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("people.png") });
  });

  test("a manager adds a photo on a phone, and turning the phone keeps the form", async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
    await signIn(page);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.locator(".sidebar").getByRole("button", { name: "Intake", exact: true }).click();
    await page.getByRole("tab", { name: /Add by hand/ }).click();
    await page.getByLabel("Legal name").fill("Casey Nguyen");
    await expect(page.getByText("Take a photo")).toBeVisible();
    await page.getByLabel("Choose a photo").setInputFiles(await picture(page));
    const preview = page.getByRole("img", { name: "Photo preview" });
    await expect(preview).toBeVisible();
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("intake-phone.png") });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 932, height: 430 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(preview).toBeVisible();
    await expect(page.getByLabel("Legal name")).toHaveValue("Casey Nguyen");
  });

  test("the chart's photo dialog fits a phone", async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
    await signIn(page);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.locator(".sidebar").getByRole("button", { name: "Individuals", exact: true }).click();
    await page.locator(".person-card").first().click();
    await page.screenshot({ path: testInfo.outputPath("chart-phone.png") });
    await page.getByRole("button", { name: "Add photo" }).click();
    const dialog = page.getByRole("dialog", { name: /^Photo of/ });
    await dialog.getByLabel("Choose a photo").setInputFiles(await picture(page));
    await expect(dialog.getByRole("img", { name: "Photo preview" })).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath("dialog-phone.png") });
    await dialog.getByRole("button", { name: "Save photo" }).scrollIntoViewIfNeeded();
    await dialog.getByRole("button", { name: "Save photo" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("img", { name: /^Photo of/ })).toBeVisible();
  });
});
