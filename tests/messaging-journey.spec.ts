import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";

/**
 * Messaging journey (sim, 2026-12-21): T592 thread addresses survive
 * reload and Back; T594 search finds a conversation; T593 the phone
 * composer is not under the floating pill.
 */
test.setTimeout(180_000);

async function signInDesktop(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

test("T592/T594: a conversation has its own address, survives reload and Back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  await page.locator(".sidebar").getByRole("button", { name: /^Messages/ }).click();
  await expect(page).toHaveURL(/#\/messages$/);

  // The demo seed leaves this administrator one unread message.
  const navButton = page.locator(".sidebar").getByRole("button", { name: /^Messages/ });
  await expect(navButton).toHaveAccessibleName("Messages 1 unread");
  const firstRow = page.locator(".message-thread-row").filter({ hasText: "Unread ·" }).first();
  await expect(firstRow).toBeVisible({ timeout: 20_000 });
  const title = (await firstRow.locator("h3").textContent())!.trim();
  await firstRow.click();
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  await expect(page.locator("#thread-heading")).toHaveText(title);
  // T595: the nav badge drops as soon as the thread is read, no reload.
  await expect(navButton).toHaveAccessibleName("Messages", { timeout: 5_000 });
  const threadUrl = page.url();

  await page.reload();
  await expect(page.locator("#thread-heading")).toHaveText(title, { timeout: 30_000 });
  expect(page.url()).toBe(threadUrl);

  await page.goBack();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(page.locator("#thread-heading")).toHaveCount(0);

  // T594: the search box filters the list to the conversation.
  await page.getByRole("searchbox").fill(title.slice(0, Math.min(6, title.length)));
  await expect(page.locator(".message-thread-row").filter({ hasText: title })).toBeVisible();
  await page.getByRole("searchbox").fill("zz-no-such-words-zz");
  await expect(page.getByText(/Nothing matches/)).toBeVisible();
});

test("T593: the phone composer and Send sit above the floating pill", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Select your home")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Cedar House/ }).click();
  await page.getByRole("button", { name: /Messages/ }).first().click();
  const thread = page.locator(".msh-list .msh-row").first();
  await expect(thread).toBeVisible({ timeout: 20_000 });
  await thread.click();

  const send = page.locator(".msh-msg-composer").getByRole("button", { name: /Send/ });
  const box = page.getByRole("textbox", { name: "Write a reply" });
  await expect(send).toBeVisible();
  const pill = page.getByRole("navigation", { name: "Mobile" });
  await expect(pill).toBeVisible();
  const pillTop = (await pill.boundingBox())!.y;
  for (const target of [send, box]) {
    const rect = (await target.boundingBox())!;
    expect(rect.y + rect.height, "above the pill").toBeLessThanOrEqual(pillTop);
  }
  await page.screenshot({ path: "test-results/t593-phone-composer.png" });
});

/**
 * PR #520 retest (2026-12-21), phone width: the shell's inbox shares the
 * desktop's conversation addresses (T592/T618), the thread on screen is
 * always the one the address names (T620), a search match lands on its
 * message (T619), and a half-written reply survives a reload (T596).
 */
async function signInPhoneInbox(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Select your home")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Cedar House/ }).click();
  await page.getByRole("button", { name: /Messages/ }).first().click();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(page.locator(".msh-list .msh-row").first()).toBeVisible({ timeout: 20_000 });
}

const threadTitle = (page: Page) => page.locator(".msh-msg-thread .msh-pass-title");

test("T592/T618/T620 phone: a thread's address survives reload, Back and Forward", async ({ page }) => {
  await signInPhoneInbox(page);
  const rows = page.locator(".msh-list .msh-row");
  expect(await rows.count(), "the demo inbox has two conversations to switch").toBeGreaterThan(1);
  const firstTitle = (await rows.nth(0).locator("strong").textContent())!.trim();
  const secondTitle = (await rows.nth(1).locator("strong").textContent())!.trim();

  await rows.nth(0).click();
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  await expect(threadTitle(page)).toHaveText(firstTitle);
  const firstUrl = page.url();

  // T592: a reload reopens the same conversation, not the list.
  await page.reload();
  await expect(threadTitle(page)).toHaveText(firstTitle, { timeout: 30_000 });
  await expect(page.locator(".msh-msg-composer")).toBeVisible();
  expect(page.url()).toBe(firstUrl);

  // ‹ Conversations → the list, and the address follows (T618).
  await page.getByRole("button", { name: "‹ Conversations" }).click();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(rows.nth(1)).toBeVisible();

  // T618/T620: a second thread takes the address and the screen at once.
  await rows.nth(1).click();
  await expect(threadTitle(page)).toHaveText(secondTitle);
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  const secondUrl = page.url();

  // Back → the list (address and screen together); Forward → second thread.
  await page.goBack();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(threadTitle(page)).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(secondUrl);
  await expect(threadTitle(page)).toHaveText(secondTitle);

  // A copied link opened fresh lands on that conversation.
  await page.goto(firstUrl);
  await page.reload();
  await expect(threadTitle(page)).toHaveText(firstTitle, { timeout: 30_000 });
  await page.screenshot({ path: "test-results/t592-phone-thread-reload.png" });
});

test("T619/T621/T596 phone: a search match lands on its message; drafts survive reload", async ({ page }) => {
  await signInPhoneInbox(page);
  await page.locator(".msh-list .msh-row").first().click();
  const bubble = page.locator(".msh-msg-bubble p").first();
  await expect(bubble).toBeVisible({ timeout: 20_000 });
  // A whole word exactly as written (no apostrophe or punctuation inside),
  // so the search matches the message text verbatim.
  const word = ((await bubble.textContent()) ?? "")
    .split(/\s+/)
    .map((part) => part.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ""))
    .find((part) => /^[A-Za-z]{5,}$/.test(part))!;
  expect(word, "a searchable word in the first message").toBeTruthy();

  // T596: a half-written reply survives a reload of this tab.
  const box = page.getByRole("textbox", { name: "Write a reply" });
  await box.fill("Half-written reply");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Write a reply" })).toHaveValue("Half-written reply", {
    timeout: 30_000,
  });
  await page.getByRole("textbox", { name: "Write a reply" }).fill("");

  await page.getByRole("button", { name: "‹ Conversations" }).click();
  const search = page.getByRole("searchbox", { name: "Search conversations and messages" });
  await search.fill(word);
  const hit = page.getByRole("region", { name: "Messages that match" }).or(
    page.locator('[aria-label="Messages that match"]'),
  ).locator(".msh-row").first();
  await expect(hit).toBeVisible({ timeout: 20_000 });
  await hit.click();

  // T619: the thread opens on the matched message, marked "Search match".
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  const found = page.locator(".msh-msg-bubble.found");
  await expect(found).toHaveCount(1);
  await expect(found.getByText("Search match")).toBeVisible();
  await expect(found).toBeInViewport();
  await page.screenshot({ path: "test-results/t619-phone-search-match.png" });

  // T621: clearing the search drops the highlight.
  await page.getByRole("button", { name: "‹ Conversations" }).click();
  await page.getByRole("searchbox", { name: "Search conversations and messages" }).fill("");
  await page.locator(".msh-list .msh-row").first().click();
  await expect(page.locator(".msh-msg-bubble.found")).toHaveCount(0);
});

/**
 * PR #523 review (round 1): every way into a conversation on the phone
 * goes through the one address writer, including the two that used to
 * skip it — a bell notice tapped while the inbox screen is current, and
 * the Messages destination tapped while a thread is open.
 */
test("PR #523 phone: a bell notice and the Messages tile keep the address in step", async ({ page }) => {
  // A second staff member sends a message, so the first has a real
  // "New message" notice in the bell.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("taylor.reed");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press("Escape");
  await page.goto("/#/messages/thread-showcase-cedar-coverage");
  const conversation = page.getByRole("article", { name: "Saturday coverage at Cedar House" });
  const reply = conversation.getByRole("textbox", { name: "Reply" });
  await expect(reply).toBeVisible({ timeout: 30_000 });
  await reply.fill("Checking in about Saturday.");
  await conversation.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Checking in about Saturday.").first()).toBeVisible();
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible({ timeout: 30_000 });

  // The recipient, on a phone, with the inbox LIST already open.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Select your home")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Cedar House/ }).click();
  await page.getByRole("button", { name: /Messages/ }).first().click();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(page.locator(".msh-list .msh-row").first()).toBeVisible({ timeout: 20_000 });

  // Inbox list open → bell → the message notice: the URL names the thread.
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const notice = page.locator(".msh-row", { hasText: /New message from/ }).first();
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await notice.click();
  await expect(page).toHaveURL(/#\/messages\/thread-showcase-cedar-coverage$/);
  await expect(threadTitle(page)).toContainText("Saturday coverage");
  // ...so a reload keeps the conversation, not the list.
  await page.reload();
  await expect(threadTitle(page)).toContainText("Saturday coverage", { timeout: 30_000 });
  await expect(page).toHaveURL(/#\/messages\/thread-showcase-cedar-coverage$/);

  // Thread open → More → Messages: the thread closes AND the URL follows.
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ }).click();
  await page.locator(".msh-row", { hasText: /^Messages/ }).first().click();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(threadTitle(page)).toHaveCount(0);
  // ...so a reload does not bring back the thread just left.
  await page.reload();
  await expect(page.locator(".msh-list .msh-row").first()).toBeVisible({ timeout: 30_000 });
  await expect(threadTitle(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/messages$/);
  await page.screenshot({ path: "test-results/pr523-phone-notice-and-tile.png" });
});

/**
 * #523 gave the phone inbox its own address and #527 gave the phone
 * schedule one. Moving straight between the two must leave each address on
 * its own screen, through Back, Forward, a reload and a followed link.
 */
test("T592/T653 phone: Messages and Scheduling each keep their own address when crossing", async ({ page }) => {
  await signInPhoneInbox(page);
  await page.locator(".msh-list .msh-row").first().click();
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  const threadUrl = page.url();
  const title = (await threadTitle(page).textContent())!.trim();
  const schedule = page.getByRole("button", { name: "This week" });
  const fromMore = async (name: RegExp) => {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name }).click();
  };

  // An open conversation → Scheduling.
  await fromMore(/^Scheduling/);
  await expect(schedule).toBeVisible();
  await expect(page).toHaveURL(/#\/scheduling$/);

  // Back → the same conversation; Forward → the schedule.
  await page.goBack();
  await expect(threadTitle(page)).toHaveText(title);
  expect(page.url()).toBe(threadUrl);
  await page.goForward();
  await expect(schedule).toBeVisible();
  await expect(page).toHaveURL(/#\/scheduling$/);
  await page.reload();
  await expect(schedule).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/scheduling$/);

  // Scheduling → Messages opens the list, and a reload stays there.
  await fromMore(/^Messages/);
  await expect(page.locator(".msh-list .msh-row").first()).toBeVisible();
  await expect(page).toHaveURL(/#\/messages$/);
  await page.reload();
  await expect(page.locator(".msh-list .msh-row").first()).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/#\/messages$/);

  // A link followed while the other screen is up.
  await page.evaluate(() => { window.location.hash = "#/scheduling"; });
  await expect(schedule).toBeVisible();
  await expect(page).toHaveURL(/#\/scheduling$/);
  await page.evaluate((url) => { window.location.hash = new URL(url).hash; }, threadUrl);
  await expect(threadTitle(page)).toHaveText(title);
  expect(page.url()).toBe(threadUrl);
});

/**
 * Dec 23 sim messaging-unread finding: a conversation read "1 unread",
 * and after its name was searched and the search cleared — without opening
 * it — the badge was reported gone. Looking for a conversation is not
 * reading it (Therap SComm parity, D66): only opening it clears the badge.
 */
const UNREAD_TITLE = "Harper Soto — morning blood pressure recheck";

test("Dec 23 unread, desktop: searching and clearing keeps unread; opening clears it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  const nav = page.locator(".sidebar").getByRole("button", { name: /^Messages/ });
  await nav.click();
  const row = page.locator(".message-thread-row").filter({ hasText: UNREAD_TITLE });
  const stillUnread = async () => {
    await expect(row.getByText("Unread · 1", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(nav).toHaveAccessibleName("Messages 1 unread");
    await expect(page.locator("#thread-heading")).toHaveCount(0);
  };
  await stillUnread();

  // By name (with Enter), then by words inside the unread message.
  const search = page.getByRole("searchbox", { name: "Search conversations and messages" });
  for (const words of ["Harper Soto", "recheck and put the reading"]) {
    await search.fill(words);
    await search.press("Enter");
    await expect(page.locator(".message-search-status")).toHaveText(/ · \d+ messages?$/);
    await stillUnread();
    await search.fill("");
    await expect(page.locator(".message-thread-row")).not.toHaveCount(1);
    await stillUnread();
  }
  await expect(page).toHaveURL(/#\/messages$/);

  // Away and back, browser Back, and a reload.
  await page.locator(".sidebar").getByRole("button", { name: /^Individuals/ }).click();
  await expect(page).not.toHaveURL(/#\/messages/);
  await nav.click();
  await stillUnread();
  await page.locator(".sidebar").getByRole("button", { name: /^Individuals/ }).click();
  await page.goBack();
  await stillUnread();
  await page.reload();
  await stillUnread();

  // Reading a different conversation leaves this one unread.
  await page.locator(".message-thread-row").filter({ hasText: "Saturday coverage" }).click();
  await expect(page.locator("#thread-heading")).toHaveText(/Saturday coverage/);
  await expect(row.getByText("Unread · 1", { exact: true })).toBeVisible();
  await expect(nav).toHaveAccessibleName("Messages 1 unread");

  await row.click();
  await expect(page.locator("#thread-heading")).toHaveText(UNREAD_TITLE);
  await expect(row.getByText(/Unread/)).toHaveCount(0);
  await expect(nav).toHaveAccessibleName("Messages");
});

test("Dec 23 unread, phone: searching and clearing keeps unread; opening clears it", async ({ page }) => {
  await signInPhoneInbox(page);
  const row = page.locator(".msh-list .msh-row").filter({ hasText: UNREAD_TITLE });
  const stillUnread = async () => {
    await expect(row.getByText("Unread · 1", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("main").getByText("1 unread message", { exact: true })).toBeVisible();
    await expect(threadTitle(page)).toHaveCount(0);
  };
  await stillUnread();
  const search = page.getByRole("searchbox", { name: "Search conversations and messages" });
  await search.fill("Harper Soto");
  await search.press("Enter");
  await expect(page.getByText(/^1 conversation · \d+ messages?$/)).toBeVisible();
  await stillUnread();
  await search.fill("");
  await stillUnread();
  await expect(page).toHaveURL(/#\/messages$/);

  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /Home/ }).click();
  await page.getByRole("button", { name: /Messages/ }).first().click();
  await stillUnread();
  await page.reload();
  await stillUnread();

  await row.click();
  await expect(threadTitle(page)).toHaveText(UNREAD_TITLE);
  await page.getByRole("button", { name: "‹ Conversations" }).click();
  await expect(row).toBeVisible();
  await expect(row.getByText(/Unread/)).toHaveCount(0);
  await expect(page.getByText(/unread message/)).toHaveCount(0);
});

/**
 * Dec 24 sim, T783: a group is named when it starts and renamed from its
 * conversation. A house group keeps its house's name (D67) and says so.
 */
test("T783 desktop: name a group at the start, then rename it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  await page.locator(".sidebar").getByRole("button", { name: /^Messages/ }).click();
  await page.getByRole("button", { name: "New conversation" }).first().click();
  const form = page.locator(".message-new-form");
  await form.getByRole("checkbox").nth(0).check();
  await expect(form.getByLabel("Subject (optional)")).toBeVisible();
  await form.getByRole("checkbox").nth(1).check();
  await form.getByLabel("Group name (optional)").fill("Weekend team");
  await form.getByLabel("First message").fill("Who is on Saturday?");
  await form.getByRole("button", { name: "Start conversation" }).click();
  const heading = page.locator("#thread-heading");
  await expect(heading).toHaveText("Weekend team");

  await page.getByRole("button", { name: "Rename group" }).click();
  const name = page.getByRole("textbox", { name: "Group name" });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Weekend team");
  for (const target of [name, page.getByRole("button", { name: "Save name" })]) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  await page.screenshot({ path: "test-results/t783-desktop-rename.png" });
  await name.fill("Weekend cover");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(heading).toHaveText("Weekend cover");
  await expect(page.locator(".message-stream").getByText(/renamed this group to “Weekend cover”/)).toBeVisible();
  await expect(page.locator(".message-thread-row").filter({ hasText: "Weekend cover" })).toBeVisible();
  await page.reload();
  await expect(heading).toHaveText("Weekend cover", { timeout: 30_000 });
});

test("T783 phone: rename a group; the new name is in the list", async ({ page }) => {
  await signInPhoneInbox(page);
  await page.getByRole("button", { name: "New conversation" }).click();
  const people = page.locator(".msh-list .msh-row");
  await people.nth(0).click();
  await people.nth(1).click();
  await page.getByLabel("Group name (optional)").fill("Weekend team");
  await page.getByLabel("First message").fill("Who is on Saturday?");
  await page.getByRole("button", { name: "Start conversation" }).click();
  await expect(threadTitle(page)).toHaveText("Weekend team");
  const rename = page.getByRole("button", { name: "Rename group" });
  expect((await rename.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await rename.click();
  const name = page.getByRole("textbox", { name: "Group name" });
  const save = page.getByRole("button", { name: "Save name" });
  for (const target of [name, save, page.getByRole("button", { name: "Cancel" })]) {
    const box = (await target.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width, "inside the phone's width").toBeLessThanOrEqual(390);
  }
  await page.screenshot({ path: "test-results/t783-phone-rename.png" });
  await name.fill("Weekend cover");
  await save.click();
  await expect(threadTitle(page)).toHaveText("Weekend cover");
  await page.getByRole("button", { name: "‹ Conversations" }).click();
  await expect(page.locator(".msh-list .msh-row").filter({ hasText: "Weekend cover" })).toBeVisible();
});

/**
 * Dec 30 sim, T839: a group can be left, after a confirm step. The
 * conversation leaves the list and its old link no longer opens it.
 */
async function leaveGroup(page: Page, title: Locator, shot: string, width: number) {
  await expect(title).toHaveText("Weekend team");
  const link = page.url();
  const leave = page.getByRole("button", { name: "Leave group" });
  await expect(page.getByRole("button", { name: "Hide conversation" })).toBeVisible();
  await leave.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/t839-${shot}-thread.png` });
  await leave.click();
  const ask = page.getByRole("alertdialog", { name: "Leave this group?" });
  await expect(ask).toContainText("The group keeps the messages, including yours.");
  const stay = ask.getByRole("button", { name: "Stay in group" });
  const confirm = ask.getByRole("button", { name: "Leave group" });
  for (const target of [stay, confirm]) {
    // The dialog scales in as it opens; measure it once it has settled.
    await expect.poll(async () => (await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    const box = (await target.boundingBox())!;
    expect(box.x + box.width, "inside the screen").toBeLessThanOrEqual(width);
  }
  await page.screenshot({ path: `test-results/t839-${shot}-confirm.png` });
  await stay.click();
  await expect(ask).toHaveCount(0);
  await expect(title).toHaveText("Weekend team");
  expect((await leave.boundingBox())!.height).toBeGreaterThanOrEqual(48);

  await leave.click();
  await confirm.click();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(page.getByText("You left the group.")).toBeVisible();
  await expect(title).toHaveCount(0);
  await expect(page.locator(".message-thread-row, .msh-list .msh-row").first()).toBeVisible();
  await expect(page.locator(".message-thread-row, .msh-list .msh-row").filter({ hasText: "Weekend team" })).toHaveCount(0);
  await page.goto(link);
  await expect(page).toHaveURL(/#\/messages$/, { timeout: 30_000 });
  await expect(title).toHaveCount(0);
}

test("T839 desktop: leave a group", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  await page.locator(".sidebar").getByRole("button", { name: /^Messages/ }).click();
  await page.getByRole("button", { name: "New conversation" }).first().click();
  const form = page.locator(".message-new-form");
  await form.getByRole("checkbox").nth(0).check();
  await form.getByRole("checkbox").nth(1).check();
  await form.getByLabel("Group name (optional)").fill("Weekend team");
  await form.getByLabel("First message").fill("Who is on Saturday?");
  await form.getByRole("button", { name: "Start conversation" }).click();
  await leaveGroup(page, page.locator("#thread-heading"), "desktop", 1280);
});

test("T839 phone: leave a group", async ({ page }) => {
  await signInPhoneInbox(page);
  await page.getByRole("button", { name: "New conversation" }).click();
  const people = page.locator(".msh-list .msh-row");
  await people.nth(0).click();
  await people.nth(1).click();
  await page.getByLabel("Group name (optional)").fill("Weekend team");
  await page.getByLabel("First message").fill("Who is on Saturday?");
  await page.getByRole("button", { name: "Start conversation" }).click();
  await leaveGroup(page, threadTitle(page), "phone", 390);
});

/**
 * Dec 24 sim, T784: the unread count is on the way to Messages, not only
 * inside it. On the phone that is the Home tile, More, and its Messages row.
 */
test("T784 phone: the count is on Home and More, survives a search, and clears on open", async ({ page }) => {
  await signInPhoneInbox(page);
  const bar = page.getByRole("navigation", { name: "Mobile" });
  const more = bar.getByRole("button", { name: "More", exact: true });
  await bar.getByRole("button", { name: "Home" }).click();
  const tile = page.locator(".msh-launcher").getByRole("button", { name: /^Messages/ });
  await expect(tile.locator(".msh-badge")).toHaveText("1 unread");
  await expect(more).toHaveAccessibleDescription("1 unread message");
  await page.screenshot({ path: "test-results/t784-phone-home.png" });
  await more.click();
  const row = page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Messages/ });
  await expect(row).toContainText("Unread · 1");
  await page.screenshot({ path: "test-results/t784-phone-more.png" });
  await row.click();

  const search = page.getByRole("searchbox", { name: "Search conversations and messages" });
  await search.fill("Harper Soto");
  await expect(page.getByText(/^1 conversation · \d+ messages?$/)).toBeVisible();
  await expect(more).toHaveAccessibleDescription("1 unread message");
  await search.fill("");
  await expect(more).toHaveAccessibleDescription("1 unread message");
  await page.screenshot({ path: "test-results/t784-phone-list.png" });

  await page.locator(".msh-list .msh-row").filter({ hasText: UNREAD_TITLE }).click();
  await expect(threadTitle(page)).toHaveText(UNREAD_TITLE);
  await expect(more).toHaveAccessibleDescription("");
  await bar.getByRole("button", { name: "Home" }).click();
  await expect(tile).toBeVisible();
  await expect(tile.locator(".msh-badge")).toHaveCount(0);
});

test("T784 desktop: the badge and the list say the count until the conversation is opened", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  const nav = page.locator(".sidebar").getByRole("button", { name: /^Messages/ });
  await expect(nav.locator(".nav-count-unread")).toBeVisible();
  await nav.click();
  await expect(page.locator(".message-unread-summary")).toHaveText("1 unread message");
  await page.screenshot({ path: "test-results/t784-desktop-list.png" });
  await page.locator(".message-thread-row.unread").click();
  await expect(nav).toHaveAccessibleName("Messages");
  await expect(page.locator(".message-unread-summary")).toHaveCount(0);
  await expect(page.locator(".message-thread-row.unread")).toHaveCount(0);
});
