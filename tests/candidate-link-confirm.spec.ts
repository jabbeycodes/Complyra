import { test, expect, type Page } from "./fixtures";
import { answerHostedHub, LONG_NAME, serveHostedHub } from "./hosted-hub";

const LATER = "2026-09-19T17:00:00Z";
const EARLIER = "2026-09-08T15:00:00Z";

/**
 * T850: one tap on Send or Revoke used to act on a candidate's link at once.
 * Each now asks first, and the backend hears nothing until the answer is yes.
 */
test.setTimeout(120_000);
let hosted: Awaited<ReturnType<typeof serveHostedHub>>;
test.describe.configure({ mode: "default" });
test.beforeAll(async () => { hosted = await serveHostedHub(); });
test.afterAll(() => hosted?.close());

async function openCandidates(page: Page) {
  await answerHostedHub(page);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/rpc/candidate_intake_manage")) return;
    const { p_action, p_id } = request.postDataJSON() as { p_action: string; p_id?: string };
    if (p_action !== "list") sent.push(`${p_action} ${p_id}`);
  });
  await page.goto(hosted.origin);
  await page.getByLabel("Provider code").fill("EVERGREEN-MO", { timeout: 60_000 });
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Provider code")).toHaveCount(0, { timeout: 30_000 });
  await page.evaluate(() => void (location.hash = "#/hub/candidates"));
  await expect(page.getByText("Document request for").first()).toBeVisible({ timeout: 30_000 });
  return sent;
}

for (const [label, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
  test(`sending and revoking a link each ask first (${label})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const sent = await openCandidates(page);
    const dialog = page.getByRole("alertdialog");
    const steps = [
      { open: page.getByRole("button", { name: "Send application link" }), title: `Send ${LONG_NAME} their application link?`, yes: "Send link", call: "issue_link rec-1" },
      { open: page.getByRole("button", { name: "Revoke link", exact: true }).first(), title: `Revoke the application link for ${LONG_NAME}?`, yes: "Revoke link", call: "revoke rec-2" },
      { open: page.getByRole("button", { name: "Reissue link" }).first(), title: `Send ${LONG_NAME} a new application link?`, yes: "Send link", call: "issue_link rec-3" },
      { open: page.getByRole("button", { name: `Send a new link` }).first(), title: `Send ${LONG_NAME} a new document request link?`, yes: "Send link", call: "resend_request req-1" },
      { open: page.getByRole("button", { name: `Revoke link for ${LONG_NAME}` }), title: `Revoke the document request link for ${LONG_NAME}?`, yes: "Revoke link", call: "revoke req-1" },
    ];
    for (const { open, title, yes, call } of steps) {
      sent.length = 0;
      await open.click();
      await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      for (const name of ["Cancel", yes]) {
        // Polled: the dialog opens at 97% and grows, so a first look measures short.
        await expect.poll(async () => (await dialog.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidate-link-${call.replace(" ", "-")}-${label}.png` });
      // Cancel, then Escape: nothing is sent, and the keyboard is back where it was.
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
      await open.click();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
      expect(sent).toEqual([]);
      // Yes acts, once.
      await open.click();
      await dialog.getByRole("button", { name: yes, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => sent).toEqual([call]);
    }
  });
}

/** Account invitations in Employee onboarding, answered from a list that remembers a revoke. */
async function answerInvitations(page: Page) {
  const sent: string[] = [];
  const invitation = (employeeId: string, name: string, expiresAt: string) => ({
    employeeId, applicationId: null, name, username: employeeId, roleKey: "dsp", activatedAt: null, expiresAt,
    revoked: false, onboarding: { status: "hired", remaining: 9, total: 9 },
  });
  const employees = [invitation("emp-live", "Alexandria Montgomery", LATER), invitation("emp-expired", LONG_NAME, EARLIER)];
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("**/rpc/employee_activation_*", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.url().endsWith("/employee_activation_status")) return route.fulfill({ headers, json: employees });
    const { p_action, p_employee } = request.postDataJSON() as { p_action: string; p_employee: string };
    sent.push(`${p_action} ${p_employee}`);
    const employee = employees.find((entry) => entry.employeeId === p_employee)!;
    employee.revoked = p_action === "revoke";
    if (p_action === "renew") employee.expiresAt = LATER;
    return route.fulfill({ headers, json: { token: p_action === "renew" ? "1a9f".repeat(16) : null } });
  });
  return sent;
}

for (const [label, width, height] of [["desktop", 1440, 900], ["phone", 390, 844]] as const) {
  test(`revoking and renewing an account invitation each ask first (${label})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openCandidates(page);
    const sent = await answerInvitations(page);
    await page.reload();
    await page.evaluate(() => void (location.hash = "#/hub/candidates"));
    const dialog = page.getByRole("alertdialog");
    const card = (name: string) => page.getByRole("article").filter({ hasText: name }).filter({ hasText: /Generate fresh invitation/ });
    const expired = card(LONG_NAME);
    const live = card("Alexandria Montgomery");
    await expect(expired).toContainText("Invitation expired", { timeout: 30_000 });
    const oldLink = "Their old link will not work.";
    const steps = [
      { row: expired, button: "Revoke invitation", title: `Revoke the account invitation for ${LONG_NAME}?`, says: "already expired", yes: "Revoke invitation", call: "revoke emp-expired", after: "Invitation revoked" },
      { row: live, button: "Generate fresh invitation", title: "Make Alexandria Montgomery a fresh account invitation?", says: oldLink, yes: "Generate invitation", call: "renew emp-live", after: "Awaiting account activation" },
      { row: live, button: "Revoke invitation", title: "Revoke the account invitation for Alexandria Montgomery?", says: "stops working right away", yes: "Revoke invitation", call: "revoke emp-live", after: "Invitation revoked" },
      { row: expired, button: "Generate fresh invitation", title: `Make ${LONG_NAME} a fresh account invitation?`, says: "Nothing changes until", yes: "Generate invitation", call: "renew emp-expired", after: "Awaiting account activation" },
    ];
    for (const { row, button, title, says, yes, call, after } of steps) {
      sent.length = 0;
      const open = row.getByRole("button", { name: button });
      await open.click();
      await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
      await expect(dialog).toContainText(says);
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      for (const name of ["Cancel", yes]) {
        await expect.poll(async () => (await dialog.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/account-invitation-${call.replace(" ", "-")}-${label}.png` });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
      await open.click();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
      expect(sent).toEqual([]);
      // Yes acts, once.
      await open.click();
      await dialog.getByRole("button", { name: yes, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(() => sent).toEqual([call]);
      await expect(row).toContainText(after);
      await expect(row.getByRole("button", { name: "Generate fresh invitation" })).toBeEnabled();
      expect(sent).toEqual([call]);
    }
    // Nothing is out to turn off once an invitation is revoked.
    await live.getByRole("button", { name: "Generate fresh invitation" }).click();
    await expect(dialog).not.toContainText(oldLink);
  });
}
