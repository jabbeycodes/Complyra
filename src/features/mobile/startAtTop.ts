/**
 * A phone screen that opens starts at its top, at once. The window is the
 * scroller for every shell screen, so without this a screen opened from low
 * on the last one starts part-way down (App's startAtTop, for full pages).
 */
export function startAtTop(): void {
  window.scrollTo({ top: 0, behavior: "instant" });
}
