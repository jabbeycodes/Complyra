import { expect, type Locator, type Page } from "./fixtures";

/** Shared checks for a one-time link shown on a phone: whole, copyable, and nothing past the edge. */
const TAP = 48;

/** The consent signing link exactly as shown: whole, its code 64 characters long. */
export async function shownSigningLink(scope: Locator | Page) {
  const link = (await scope.getByRole("group", { name: "Secure signing link" }).locator(".candidate-share-url").textContent()) ?? "";
  expect(link).toMatch(/#\/consent-sign\/[0-9a-f]{64}$/);
  return link;
}

/** Every character is inside its box and the screen, and selecting the text gives the exact link. */
export async function expectWhole(text: Locator, link: string) {
  const seen = await text.evaluate((element) => {
    const node = element.firstChild as Text;
    const body = (element.closest(".modal-body") ?? element).getBoundingClientRect();
    const right = Math.min(body.right, document.documentElement.clientWidth);
    let inView = 0;
    for (let i = 0; i < node.length; i += 1) {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      if (box.width > 0 && box.left >= body.left && box.right <= right + 0.5) inView += 1;
    }
    getSelection()!.selectAllChildren(element);
    const selected = getSelection()!.toString();
    getSelection()!.removeAllRanges();
    return { inView, selected };
  });
  expect(seen).toEqual({ inView: link.length, selected: link });
}

/** Finger-sized controls inside the screen, and neither the page nor `scroller` moves sideways. */
export async function expectFits(page: Page, controls: Locator[], scroller: Locator) {
  for (const control of controls) {
    const name = await control.innerText();
    const box = (await control.boundingBox())!;
    expect(box.height, `${name}: height`).toBeGreaterThanOrEqual(TAP);
    expect(box.width, `${name}: width`).toBeGreaterThanOrEqual(TAP);
    expect(box.x + box.width, `${name}: right edge`).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(await control.evaluate((el) => el.scrollWidth - el.clientWidth), `${name}: clipped`).toBeLessThanOrEqual(0);
  }
  const sideways = await scroller.evaluate((body) => Math.max(
    body.scrollWidth - body.clientWidth,
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  ));
  expect(sideways).toBeLessThanOrEqual(0);
}

export const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
export const blockCopying = (page: Page) => page.evaluate(() => {
  navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"));
});
