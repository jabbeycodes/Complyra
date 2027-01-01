import { test, expect, reloadWithDemoEdit, type Page } from "./fixtures";

/**
 * "Your profile" reads the person's e-signature after it opens. While it did,
 * "Loading…" sat against the Workspace settings button with nothing between
 * them, and the answer then pushed Settings to where Sign out had been, so a
 * tap meant for Sign out opened Settings.
 */
const SIZES = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
/** A wide PNG, like a drawn signature: 900 by 200. */
const wideSignature = () => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 200 });
  canvas.getContext("2d")!.fillRect(20, 90, 860, 20);
  return canvas.toDataURL("image/png").split(",")[1];
};

/** Signature files come from IndexedDB in the demo store. Holding it open holds the dialog in its loading state. */
async function holdableFiles(page: Page) {
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const waiting: (() => void)[] = [];
    const hold = { on: false, release() { hold.on = false; waiting.splice(0).forEach((go) => go()); } };
    Object.assign(window, { fileHold: hold });
    IDBFactory.prototype.open = function (...args) {
      if (!hold.on) return open.apply(this, args);
      const later = {} as Record<string, unknown> & { onsuccess?: () => void; onerror?: () => void };
      waiting.push(() => {
        const request = open.apply(this, args);
        request.onsuccess = () => { later.result = request.result; later.onsuccess?.(); };
        request.onerror = () => { later.error = request.error; later.onerror?.(); };
      });
      return later as unknown as IDBOpenDBRequest;
    };
  });
}
const setHold = (page: Page, on: boolean) => page.evaluate((next) => {
  const { fileHold } = window as unknown as { fileHold: { on: boolean; release(): void } };
  if (next) fileHold.on = true; else fileHold.release();
}, on);

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ timeout: 3_000 }).then(() => page.keyboard.press("Escape")).catch(() => undefined);
}

/** File an adopted signature for the signed-in person, images included. */
async function adoptSignature(page: Page) {
  const image = await page.evaluate(wideSignature);
  const owner = await reloadWithDemoEdit(page, (db) => {
    const me = db.profiles.find((row: { username: string }) => row.username === "sarah.mitchell");
    const at = "2026-09-01T12:00:00Z";
    db.userSignatures = [{
      userId: me.id, agencyId: me.homeAgencyId, adoptedAt: at, consentAt: at, consentTextVersion: "1",
      signaturePath: `${me.id}/signature.png`, initialsPath: `${me.id}/initials.png`,
    }];
    return me.id as string;
  });
  await page.evaluate(({ owner: id, image: png }) => new Promise<void>((resolve, reject) => {
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0)).buffer;
    const request = indexedDB.open("complyra-files", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("files")) request.result.createObjectStore("files");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const write = request.result.transaction("files", "readwrite");
      for (const name of ["signature", "initials"]) write.objectStore("files").put({ mime: "image/png", bytes }, `${id}/${name}.png`);
      write.oncomplete = () => { request.result.close(); resolve(); };
    };
  }), { owner, image });
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
}

async function openProfile(page: Page) {
  const opener = page.getByRole("button", { name: "Your profile" });
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Your profile" });
  await expect(dialog).toBeVisible();
  await settled(page);
  return { dialog, opener };
}
/**
 * The dialog springs in; its boxes are only true once that has finished. For
 * its first frames it is held at the start of the spring (data-starting-style)
 * with no animation yet, so "no animations" alone also means "not begun".
 */
const settled = (page: Page) =>
  expect.poll(() => page.locator(".modal").evaluate((el) =>
    el.hasAttribute("data-starting-style") ? "not begun" : el.getAnimations().length)).toBe(0);

/** Where each part sits, and what is painted over the loading words. */
const layout = (page: Page) => page.locator(".modal").evaluate((modal) => {
  const button = (name: string) => [...modal.querySelectorAll("button")].find((el) => el.textContent?.includes(name))!;
  const box = (el: Element) => { const { top, bottom, height } = el.getBoundingClientRect(); return { top, bottom, height }; };
  const text = [...modal.querySelectorAll("p")].find((el) => el.textContent?.startsWith("Loading"));
  const range = document.createRange();
  if (text) range.selectNodeContents(text);
  const words = text ? range.getBoundingClientRect() : null;
  const body = modal.querySelector(".modal-body")!;
  return {
    words: words && { top: words.top, bottom: words.bottom },
    covered: words !== null && [0.05, 0.5, 0.95].some((x) => [0.1, 0.5, 0.9].some((y) =>
      document.elementFromPoint(words.left + words.width * x, words.top + words.height * y) !== text)),
    clipped: Boolean(text) && text!.scrollWidth > text!.clientWidth,
    sideways: body.scrollWidth - body.clientWidth,
    section: box(modal.querySelector(".profile-signature")!),
    settings: box(button("Workspace settings")),
    signOut: box(button("Sign out")),
  };
});

for (const size of SIZES) {
  test(`the profile dialog keeps its loading words clear and its buttons still at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await holdableFiles(page);
    await signIn(page);

    // Nobody has adopted a signature in the sample workspace.
    const first = await openProfile(page);
    await expect(first.dialog.getByRole("button", { name: "Adopt signature", exact: true })).toBeVisible();
    const none = await layout(page);
    await page.keyboard.press("Escape");
    await expect(first.dialog).toBeHidden();

    await adoptSignature(page);
    await setHold(page, true);
    const { dialog, opener } = await openProfile(page);
    await expect(dialog.getByText(/^Loading/)).toBeVisible();
    const loading = await layout(page);
    expect(loading.covered).toBe(false);
    expect(loading.clipped).toBe(false);
    expect(loading.settings.top - loading.words!.bottom).toBeGreaterThanOrEqual(16);
    await expect(dialog.getByRole("status")).toHaveText("Loading your signature…");

    await setHold(page, false);
    await expect(dialog.getByRole("img", { name: "Your adopted signature" })).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveCount(0);
    const adopted = await layout(page);

    // Whatever the answer is, the buttons stay where they were first drawn.
    for (const after of [none, adopted]) {
      expect(Math.abs(after.settings.top - loading.settings.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.signOut.top - loading.signOut.top)).toBeLessThanOrEqual(1);
    }
    for (const state of [none, loading, adopted]) {
      expect(state.settings.top - state.section.bottom).toBeGreaterThanOrEqual(16);
      expect(state.signOut.top - state.settings.bottom).toBeGreaterThanOrEqual(8);
      expect(state.settings.height).toBeGreaterThanOrEqual(48);
      expect(state.signOut.height).toBeGreaterThanOrEqual(48);
      expect(state.sideways).toBeLessThanOrEqual(1);
    }
    await dialog.getByRole("button", { name: "Sign out" }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: "Sign out" })).toBeInViewport({ ratio: 0.95 });

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });
}

test("the profile dialog closes with Escape while its signature is still loading", async ({ page }) => {
  await page.setViewportSize(SIZES[1]);
  await holdableFiles(page);
  await signIn(page);
  await adoptSignature(page);
  await setHold(page, true);
  const { dialog, opener } = await openProfile(page);
  await expect(dialog.getByText(/^Loading/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close dialog" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
