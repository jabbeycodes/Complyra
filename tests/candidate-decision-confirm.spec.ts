import { test, expect, type Locator, type Page } from "./fixtures";
import { answerHostedHub, LONG_NAME, serveHostedHub } from "./hosted-hub";

/**
 * Rejecting, withdrawing, replacing an open document request and revoking an
 * onboarding exception each used to act on one click. Each now asks first, and
 * the backend hears nothing until the answer is yes.
 */
test.setTimeout(120_000);
let hosted: Awaited<ReturnType<typeof serveHostedHub>>;
test.describe.configure({ mode: "default" });
test.beforeAll(async () => { hosted = await serveHostedHub(); });
test.afterAll(() => hosted?.close());

const EARLIER = "2026-09-08T15:00:00Z";
const LATER = "2026-09-19T17:00:00Z";
const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const CLOSED = { reject: "rejected", withdraw: "withdrawn" } as const;

/** One application the backend remembers: a decision closes it and its request link. */
async function openCandidates(page: Page, { linkOut = true, exceptionMet = false } = {}) {
  await answerHostedHub(page);
  const sent: string[] = [];
  let status = "review";
  let excepted = true;
  const link = { id: "req-1", follow_up: true, candidate_name: LONG_NAME, application_id: "app-1", position: null,
    issued_at: EARLIER, expires_at: LATER, submitted_at: null, revoked_at: linkOut ? null : EARLIER as string | null, status: null,
    request_fields: { cpr_certificate: "required" } };
  const application = () => ({ id: "app-1", follow_up: false, candidate_name: LONG_NAME, position: "Direct Support Professional",
    email: "person@example.com", expires_at: LATER, submitted_at: EARLIER, revoked_at: null, status,
    documents: ["resume"], fields: { resume: "required" } });
  await page.route("**/rpc/candidate_intake_manage", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { p_action: action, p_id: id } = route.request().postDataJSON() as { p_action: string; p_id?: string };
    if (action === "list") return route.fulfill({ headers, json: [application(), link] });
    if (action === "detail") {
      return route.fulfill({ headers, json: { answers: { name: LONG_NAME }, consent_text: null, documents: ["resume"], notes: [], status } });
    }
    sent.push(`${action} ${id}`);
    if (action === "reject" || action === "withdraw") { status = CLOSED[action]; link.revoked_at = EARLIER; }
    return route.fulfill({ headers, json: { id, token: action === "request_documents" ? "1a9f".repeat(16) : null } });
  });
  await page.route("**/rpc/employee_onboarding", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { p_action: action, p_key: key } = route.request().postDataJSON() as { p_action?: string; p_key?: string };
    if (action) { sent.push(`${action} ${key}`); excepted = false; }
    const remaining = excepted || exceptionMet ? 0 : 1;
    return route.fulfill({ headers, json: { status: remaining ? "partial" : "complete", remaining, total: 9, items: [
      { key: "training:cpi", label: "Crisis Prevention Institute training", satisfied: exceptionMet,
        reason: excepted ? "Class is booked for October." : null, exceptionAt: excepted ? EARLIER : null },
    ] } });
  });
  await page.goto(hosted.origin);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO", { timeout: 60_000 });
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
  await page.evaluate(() => void (location.hash = "#/hub/candidates"));
  await expect(page.getByRole("button", { name: "Open application" })).toBeVisible({ timeout: 30_000 });
  return sent;
}

/** Asks, takes no for an answer twice, then acts once on yes. */
async function asksFirst(page: Page, sent: string[], { open, title, says, yes, call, shot }: {
  open: Locator; title: string; says: string[]; yes: string; call: string; shot: string;
}) {
  const dialog = page.getByRole("alertdialog");
  await open.click();
  await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
  for (const line of says) await expect(dialog).toContainText(line);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  for (const name of ["Cancel", yes]) {
    // Polled: the dialog opens at 97% and grows, so a first look measures short.
    await expect.poll(async () => (await dialog.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidate-decision-${shot}.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(sent).toEqual([]);
  // A double-click asks one question, and a double yes acts once.
  await open.dblclick();
  await dialog.getByRole("button", { name: yes, exact: true }).dblclick();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sent).toEqual([call]);
}

for (const [label, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
  test.describe(label, () => {
    test.use({ viewport: { width, height } });

    for (const { button, title, call, after } of [
      { button: "Reject application", title: `Reject the application from ${LONG_NAME}?`, call: "reject", after: "Rejected" },
      { button: "Record withdrawal", title: `Record that ${LONG_NAME} withdrew?`, call: "withdraw", after: "Withdrawn" },
    ]) {
      test(`${button} asks first (${label})`, async ({ page }) => {
        const sent = await openCandidates(page);
        await page.getByRole("button", { name: "Open application" }).click();
        await asksFirst(page, sent, {
          open: page.getByRole("button", { name: button }), title, yes: button, call: `${call} app-1`, shot: `${call}-${label}`,
          says: ["This cannot be undone.", "Their open document request link stops working right away."],
        });
        await expect(page.locator("p.candidate-status")).toContainText(after);
        await expect(page.getByRole("button", { name: button })).toHaveCount(0);
        expect(sent).toEqual([`${call} app-1`]);
      });
    }

    test(`a new document request asks before it turns off the open one (${label})`, async ({ page }) => {
      const sent = await openCandidates(page);
      await page.getByRole("button", { name: "Open application" }).click();
      await page.getByRole("button", { name: "Request additional information" }).click();
      const form = page.locator("form.candidate-request");
      await form.getByRole("combobox").first().selectOption("required");
      await asksFirst(page, sent, {
        open: form.getByRole("button", { name: "Create document request link" }), title: `Replace the open document request for ${LONG_NAME}?`,
        says: ["The link they have now stops working right away.", "only for the documents chosen here"],
        yes: "Create new link", call: "request_documents app-1", shot: `replace-request-${label}`,
      });
      await expect(page.locator(".candidate-share-url")).toHaveCount(1);
    });

    test(`Revoke exception asks first (${label})`, async ({ page }) => {
      const sent = await openCandidates(page);
      await page.getByRole("button", { name: "Review requirements" }).click();
      await asksFirst(page, sent, {
        open: page.getByRole("button", { name: "Revoke exception" }), title: "Revoke the exception for Crisis Prevention Institute training?",
        says: ["counts as outstanding again", "document a new exception"],
        yes: "Revoke exception", call: "revoke_exception training:cpi", shot: `revoke-exception-${label}`,
      });
      await expect(page.getByRole("button", { name: "Document exception" })).toBeVisible();
    });
  });
}

test("with no request link out, a decision does not mention one and a first request does not ask", async ({ page }) => {
  const sent = await openCandidates(page, { linkOut: false });
  const dialog = page.getByRole("alertdialog");
  await page.getByRole("button", { name: "Open application" }).click();
  await page.getByRole("button", { name: "Reject application" }).click();
  await expect(dialog).toContainText("This cannot be undone.");
  await expect(dialog).not.toContainText("link");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // A press outside the question is ignored until it has faded out.
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Request additional information" }).click();
  const form = page.locator("form.candidate-request");
  await form.getByRole("combobox").first().selectOption("required");
  await form.getByRole("button", { name: "Create document request link" }).click();
  await expect.poll(() => sent).toEqual(["request_documents app-1"]);
  await expect(dialog).toHaveCount(0);
});

test("revoking an exception for a requirement already met does not call it outstanding", async ({ page }) => {
  await openCandidates(page, { exceptionMet: true });
  await page.getByRole("button", { name: "Review requirements" }).click();
  await page.getByRole("button", { name: "Revoke exception" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("already met");
  await expect(page.getByRole("alertdialog")).not.toContainText("outstanding");
});

/** Another tab's save makes this one read the workspace again; the question on screen must outlive that. */
test("a save in another tab while the question is up neither answers it nor asks twice", async ({ page }) => {
  const sent = await openCandidates(page);
  const dialog = page.getByRole("alertdialog");
  const title = `Reject the application from ${LONG_NAME}?`;
  await page.evaluate(() => {
    new BroadcastChannel("complyrer-saved").onmessage = () => { document.documentElement.dataset.heard = "yes"; };
  });
  const other = await page.context().newPage();
  await other.clock.setFixedTime(new Date("2026-09-12T17:00:00.000Z"));
  await other.goto(`${hosted.origin}/#/plans/00000000-0000-4000-8000-000000000101`);
  await other.getByRole("button", { name: "Edit allergies" }).click({ timeout: 30_000 });
  const editor = other.getByRole("form", { name: "Edit allergies" });
  await editor.getByRole("button", { name: "Add allergen" }).click();
  await editor.getByLabel("Allergen").last().fill("Testberry");

  await page.getByRole("button", { name: "Open application" }).click();
  await page.getByRole("button", { name: "Reject application" }).click();
  await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
  await editor.getByRole("button", { name: "Save allergies" }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-heard", "yes");

  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
  expect(sent).toEqual([]);
  await dialog.getByRole("button", { name: "Reject application", exact: true }).click();
  await expect(page.locator("p.candidate-status")).toContainText("Rejected");
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);
  expect(sent).toEqual(["reject app-1"]);
  // Nothing is half-typed here, so leaving the page does not ask.
  await page.evaluate(() => void (location.hash = "#/individuals"));
  await expect(page.getByRole("button", { name: "Add an individual" }).first()).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
