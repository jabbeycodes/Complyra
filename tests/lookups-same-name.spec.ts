import { test, expect, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

/**
 * Two Individuals of one name in one house. The Dashboard's person filter, the
 * Audit center, Ask Complyrer and the suggested due date each found a person by
 * name, so they showed (or used) the other one's records too.
 */
test.setTimeout(180_000);
const NAME = "Same Name";
const HOUSE = "Shared House";
const BORN = ["1990-05-05", "1971-02-03"];
const LABEL = [`${NAME} · born May 5, 1990`, `${NAME} · born Feb 3, 1971`];
const PEOPLE = [0, 1] as const;

const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true }).click();

async function start(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  // The demo's own homes are full, so the two share a new one.
  await sidebar(page, "Sites & programs");
  await page.getByRole("button", { name: "Add a site" }).click();
  const site = page.getByRole("dialog", { name: "Add a program site" });
  await site.getByLabel("Site name").fill(HOUSE);
  await site.getByLabel("Address").fill("1 Example Way");
  await site.getByRole("button", { name: "Create site" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  for (const born of BORN) {
    await sidebar(page, "Individuals");
    await page.getByRole("button", { name: "Add an individual" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add an individual" });
    await dialog.getByRole("tab", { name: /Add by hand/ }).click();
    await dialog.getByLabel("Legal name").fill(NAME);
    await dialog.getByLabel("Date of birth").fill(born);
    await dialog.getByLabel("Program site").selectOption({ label: HOUSE });
    await fillAdmissionEssentials(dialog);
    await dialog.getByRole("button", { name: "Add Individual", exact: true }).click();
    await confirmAdmit(page);
    await expect(page.locator(".individual-chart").getByRole("heading", { level: 1, name: NAME })).toBeVisible({ timeout: 20_000 });
  }
}

/** Opens "Add requirement" (or "Add document") on the nth person of that name. */
async function formFor(page: Page, nth: number, upload = false) {
  await sidebar(page, upload ? "Documents" : "Requirements");
  await page.getByRole("button", { name: upload ? "Add document" : "Add requirement", exact: true }).click();
  const form = page.getByRole("dialog", { name: upload ? "Add a document" : "Create a requirement draft" });
  await form.getByLabel("Program site").selectOption({ label: HOUSE });
  await pick(form.getByLabel("Individual", { exact: true }), nth);
  return form;
}

/** Picks the nth person of that name in a list, whatever the option says. */
async function pick(select: ReturnType<Page["locator"]>, nth: number) {
  const options = select.locator("option").filter({ hasText: NAME });
  await expect(options).toHaveCount(2);
  await options.nth(nth).evaluate((option: HTMLOptionElement) => {
    const list = option.closest("select")!;
    list.selectedIndex = option.index;
    list.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect.soft(await select.locator("option:checked").textContent(), "the list says which one").toBe(LABEL[nth]);
}

const CHECKS = ["First person check", "Second person check"];
async function oneRequirementEach(page: Page) {
  for (const nth of PEOPLE) {
    const form = await formFor(page, nth);
    await form.getByLabel("Requirement", { exact: true }).fill(CHECKS[nth]);
    await form.getByLabel("Source document & version").fill("Agency requirement");
    await form.getByLabel("Due date").fill("2026-09-20");
    await form.getByRole("button", { name: "Save draft for review" }).click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
}

test("Dashboard: tapping one of them narrows to that one", async ({ page }) => {
  await start(page);
  await sidebar(page, "Dashboard");
  await page.getByLabel("Filter by house", { exact: true }).selectOption({ label: HOUSE });
  const panel = page.locator("section.compliance-scores");
  const rows = panel.getByRole("list", { name: "Scores by Individual" }).locator("button.dash-house-pick");
  for (const nth of PEOPLE) {
    await expect(rows).toHaveCount(2);
    await rows.nth(nth).click();
    await expect.soft(panel).toContainText(`${LABEL[nth]} at ${HOUSE}: only items that belong to this person.`);
    await expect.soft(panel).not.toContainText("does not name exactly one Individual");
    await expect(page.getByLabel("Filter by person")).toHaveValue(LABEL[nth]);
    await panel.getByRole("button", { name: "Whole house" }).click();
  }
  // Typing starts a new search: the name alone fits both, so it stays at the house.
  await rows.first().click();
  await page.getByLabel("Filter by person").fill("Same");
  await expect(rows).toHaveCount(2);
});

test("Audit center: the Individual filter lists only that one's requirements", async ({ page }) => {
  await start(page);
  await oneRequirementEach(page);
  await sidebar(page, "Audit center");
  const matching = page.locator(".audit-summary div").filter({ hasText: "Matching requirements" }).locator("strong");
  for (const nth of PEOPLE) {
    await pick(page.locator(".audit-filters").getByLabel("Individual"), nth);
    await expect.soft(page.getByRole("button", { name: CHECKS[nth], exact: true })).toBeVisible();
    await expect.soft(page.getByRole("button", { name: CHECKS[1 - nth], exact: true })).toHaveCount(0);
    await expect.soft(matching).toHaveText("1");
  }
});

test("Ask Complyrer: asks which one, then answers for that one only", async ({ page }) => {
  await start(page);
  await oneRequirementEach(page);
  await page.getByRole("button", { name: /Ask Complyrer/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Ask Complyrer" });
  const answer = dialog.locator(".copilot-answer");
  for (const nth of PEOPLE) {
    await dialog.getByLabel("Ask a compliance question").fill(`What is open for ${NAME}?`);
    await dialog.getByRole("button", { name: "Send question" }).click();
    await expect(answer).toContainText("2 Individuals match");
    await expect(answer).not.toContainText("person check");
    await answer.getByRole("button", { name: LABEL[nth] }).click();
    await expect(answer).toContainText(LABEL[nth]);
    await expect(answer).toContainText(CHECKS[nth]);
    await expect(answer).not.toContainText(CHECKS[1 - nth]);
  }
});

test("Add requirement: the suggested due date comes from that one's own plan", async ({ page }) => {
  await start(page);
  const upload = await formFor(page, 1, true);
  await upload.getByLabel("What is this document?").selectOption("pcsp");
  await upload.getByLabel("Choose sample PDF").setInputFiles({
    name: "plan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fictional-data-for-test"),
  });
  await upload.getByLabel("Requirement", { exact: true }).fill("Read the plan");
  await upload.getByLabel("Effective / first due date").fill("2026-11-20");
  await upload.getByRole("button", { name: "Save draft for review" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  const form = await formFor(page, 0);
  const due = form.getByLabel("Due date");
  await expect.soft(due, "no plan of their own: today").toHaveValue("2026-09-12");
  await pick(form.getByLabel("Individual", { exact: true }), 1);
  await expect.soft(due, "their own plan's date").toHaveValue("2026-11-20");
});
