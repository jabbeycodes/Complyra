/**
 * A repeating read that only runs while someone can see the tab.
 *
 * A hidden tab sends nothing. Coming back reads at once, so what is on screen
 * never waits for the next turn, and the turns start again from there. Where
 * there is no page (scripts, tests without a DOM) it simply repeats.
 *
 * The caller makes its own first read. Returns the function that stops it.
 */
export function pollWhileVisible(read: () => void, everyMs: number): () => void {
  const page = globalThis.document as Document | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const start = () => {
    pause();
    timer = setInterval(read, everyMs);
  };
  const onVisibility = () => {
    if (page?.visibilityState === "hidden") return pause();
    start();
    read();
  };
  if (page?.visibilityState !== "hidden") start();
  page?.addEventListener("visibilitychange", onVisibility);
  return () => {
    pause();
    page?.removeEventListener("visibilitychange", onVisibility);
  };
}
