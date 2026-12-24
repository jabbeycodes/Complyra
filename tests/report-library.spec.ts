import { test, expect, type Page } from "./fixtures";

async function signIn(page: Page, username = "sarah.mitchell") {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Report Library" })).toBeVisible();
}

function card(page: Page, title: string) {
  return page.locator(".report-card", {
    has: page.getByRole("heading", { name: title, exact: true }),
  });
}

test("report library lists the catalog grouped by module and runs a report", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Report Library" }).click();
  await expect(page.getByRole("heading", { name: "Report Library" })).toBeVisible();

  // Catalog groups and representative entries across the modules.
  await expect(page.getByRole("heading", { name: "Agency & compliance" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Home checks & safety" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Individual records" })).toBeVisible();
  await expect(card(page, "Compliance report")).toBeVisible();
  await expect(card(page, "Monthly mileage sheet")).toBeVisible();
  await expect(card(page, "QA audit report")).toBeVisible();
  await expect(card(page, "Staff training checklist")).toBeVisible();

  // Running the compliance report produces a real PDF download.
  const downloadPromise = page.waitForEvent("download");
  await card(page, "Compliance report")
    .getByRole("button", { name: "Download PDF" })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/compliance.*\.pdf$/i);
});

test("a home's Overview links into the library scoped to that home", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Sites & programs", exact: true }).click();
  await page
    .locator(".location-card")
    .filter({ hasText: "Cedar House" })
    .getByRole("button", { name: /Open site/ })
    .click();
  // The site title is the h1; the coverage board's h2 ("Cedar House
  // coverage") also matches a bare name lookup.
  await expect(page.getByRole("heading", { name: "Cedar House", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Open reports for this home" }).click();
  await expect(page.getByRole("heading", { name: "Report Library" })).toBeVisible();
  const drillCard = card(page, "Drill schedule");
  await expect(drillCard).toBeVisible();
  await expect(drillCard.getByLabel("Home")).toHaveValue(/.+/);
  const selected = await drillCard
    .getByLabel("Home")
    .locator("option:checked")
    .textContent();
  expect(selected).toContain("Cedar House");
});

test("report library search narrows the catalog", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Report Library" }).click();
  await page.getByLabel("Search reports").fill("mileage");
  await expect(card(page, "Monthly mileage sheet")).toBeVisible();
  await expect(card(page, "Yearly mileage summary")).toBeVisible();
  await expect(card(page, "Compliance report")).toHaveCount(0);
});

/*
 * T29 (2026-12-07): after Print, every later PDF download and nav click
 * failed silently until a reload. Print ran the browser's print dialog
 * on the app's own tab through a hidden iframe (the dialog is modal to
 * that tab) and tore the iframe down on a 2-second timer under the
 * still-open dialog. Each test below runs print → download → download
 * again → navigate; the second download is the one that used to fail.
 */
async function downloadTwiceThenNavigate(page: Page) {
  const compliance = card(page, "Compliance report");
  for (const attempt of [1, 2]) {
    const downloadPromise = page.waitForEvent("download");
    await compliance.getByRole("button", { name: "Download PDF" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename(), `download ${attempt} after print`).toMatch(/compliance.*\.pdf$/i);
    await expect(compliance.getByText("Downloaded.")).toBeVisible();
  }
  await page.getByRole("button", { name: "QA Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Report Library" })).toHaveCount(0);
  await expect(page.locator(".qa-new-audit")).toBeVisible();
}

test("T29: Print opens the PDF in its own tab and leaves the app working", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    const open = window.open.bind(window);
    const opened: string[] = [];
    (window as unknown as { printTabs: string[] }).printTabs = opened;
    window.open = (url?: string | URL, ...rest) => {
      opened.push(String(url));
      return open(url, ...rest);
    };
  });
  await signIn(page);
  await page.getByRole("button", { name: "Report Library" }).click();
  const compliance = card(page, "Compliance report");

  const popupPromise = page.waitForEvent("popup");
  await compliance.getByRole("button", { name: "Print" }).click();
  await popupPromise;
  // (Headless Chromium has no PDF viewer, so the tab itself turns into a
  // download there; the URL handed to the new tab is what is pinned.)
  const tabs = await page.evaluate(() => (window as unknown as { printTabs: string[] }).printTabs);
  expect(tabs).toHaveLength(1);
  expect(tabs[0]).toMatch(/^blob:/);
  await expect(compliance.getByText("Opened for printing.")).toBeVisible();
  // Nothing is left on the app's tab for the print dialog to sit on.
  await expect(page.locator("iframe")).toHaveCount(0);

  await downloadTwiceThenNavigate(page);
});

test("T29: with pop-ups blocked, the print frame outlives the dialog and goes once the person is back", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: true, configurable: true });
    window.open = () => null;
  });
  await signIn(page);
  await page.getByRole("button", { name: "Report Library" }).click();
  const compliance = card(page, "Compliance report");

  await compliance.getByRole("button", { name: "Print" }).click();
  await expect(compliance.getByText("Opened for printing.")).toBeVisible();
  const frame = page.locator("iframe[aria-hidden='true']");
  await expect(frame).toHaveCount(1);
  // The old helper removed it 2s after load, under the open dialog.
  await page.waitForTimeout(3_000);
  await expect(frame).toHaveCount(1);

  await downloadTwiceThenNavigate(page);
  await expect(frame).toHaveCount(0);
});

test("T29: a browser that only downloads PDFs gets a named download from Print, and the app keeps working", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "pdfViewerEnabled", { value: false, configurable: true });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Report Library" }).click();
  const compliance = card(page, "Compliance report");

  const printDownload = page.waitForEvent("download");
  await compliance.getByRole("button", { name: "Print" }).click();
  expect((await printDownload).suggestedFilename()).toMatch(/compliance.*\.pdf$/i);
  await expect(compliance.getByText(/print it from the downloaded file/)).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);

  await downloadTwiceThenNavigate(page);
});
