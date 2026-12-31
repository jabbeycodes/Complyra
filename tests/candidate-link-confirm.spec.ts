import { test, expect, type Page } from "./fixtures";
import { answerHostedHub, LONG_NAME, serveHostedHub } from "./hosted-hub";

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
