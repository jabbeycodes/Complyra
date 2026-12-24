/**
 * T727: Back and Forward return to the place the person left.
 *
 * The window scrolls for every screen, and the browser's own restoration
 * cannot be used here: it scrolls the moment the entry changes, while the
 * screen it belongs to is still loading its rows and is too short to reach
 * the place. So the app keeps the place itself, one per history entry:
 *
 *  - each scroll is noted against the entry on screen;
 *  - Back/Forward (and a reload) scroll to that entry's place, again each
 *    time the page grows, until it is reached and the page is quiet;
 *  - a touch, click, wheel or key hands the page back to the person at once.
 *
 * Entries are told apart by the Navigation API's key, which survives
 * replaceState (the shell rewrites addresses in place). A browser without
 * it falls back to address + shell screen: the last place on that screen.
 */
const STORE_KEY = "complyrer.scrollPlaces";
const GIVE_UP_MS = 6000;
/** T736: a reload fills the screen only once the workspace has loaded again.
 *  On a slow connection that is longer than 6 s, and My Tasks came up at its
 *  top. A touch, click, wheel or key still ends the wait at once. */
const RELOAD_GIVE_UP_MS = 30_000;
/** Longer than the gap between a screen's first rows and its slower ones. */
const QUIET_MS = 1500;
const MAX_ENTRIES = 60;

/** A new place moves its entry to the end; the oldest entries drop off. */
export function rememberPlace(places: Map<string, number>, key: string, top: number): void {
  places.delete(key);
  places.set(key, Math.max(0, Math.round(top)));
  while (places.size > MAX_ENTRIES) places.delete(places.keys().next().value!);
}

/** What was stored for this tab; anything unreadable counts as nothing. */
export function readPlaces(stored: string | null): Map<string, number> {
  try {
    const rows: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(rows)) return new Map();
    return new Map(
      rows.filter(
        (row): row is [string, number] =>
          Array.isArray(row) && typeof row[0] === "string" && Number.isFinite(row[1]),
      ),
    );
  } catch {
    return new Map();
  }
}

/** Identifies a history entry when the browser has no Navigation API. */
export function fallbackEntryKey(hash: string, state: unknown): string {
  const view =
    state && typeof state === "object" ? (state as { mobileView?: unknown }).mobileView : undefined;
  return `${hash}|${typeof view === "string" ? view : ""}`;
}

function entryKey(): string {
  const { navigation } = window as unknown as {
    navigation?: { currentEntry?: { key?: string } | null };
  };
  return navigation?.currentEntry?.key || fallbackEntryKey(window.location.hash, window.history.state);
}

let stopReturning: (() => void) | null = null;

/** True while Back/Forward is putting the page where the person left it. */
export function returningToPlace(): boolean {
  return stopReturning !== null;
}

/**
 * A screen that opens starts at its top, at once. Coming back to one with
 * Back or Forward is not opening it: the place it was left at wins.
 */
export function startAtTop(): void {
  if (!returningToPlace()) window.scrollTo({ top: 0, behavior: "instant" });
}

function returnTo(top: number, giveUpMs = GIVE_UP_MS): void {
  stopReturning?.();
  let quiet: number | undefined;
  const settle = () => {
    window.scrollTo({ top, behavior: "instant" });
    window.clearTimeout(quiet);
    // Reached: hold it until the page has stopped changing size.
    if (Math.abs(window.scrollY - top) <= 1) quiet = window.setTimeout(stop, QUIET_MS);
  };
  const grown = new ResizeObserver(settle);
  const giveUp = window.setTimeout(() => stop(), giveUpMs);
  const stop = () => {
    grown.disconnect();
    window.clearTimeout(quiet);
    window.clearTimeout(giveUp);
    if (stopReturning === stop) stopReturning = null;
  };
  stopReturning = stop;
  // Observing also reports the first size, after the new screen is laid out.
  grown.observe(document.body);
}

/** Installed once, before the app renders. */
export function installScrollPlace(): void {
  if (!("scrollRestoration" in window.history) || typeof ResizeObserver === "undefined") return;
  window.history.scrollRestoration = "manual";
  let places = new Map<string, number>();
  try {
    places = readPlaces(window.sessionStorage.getItem(STORE_KEY));
  } catch {
    // Storage unavailable: places last until the next reload.
  }

  // First in line (capture), so the screens that render because of this same
  // event already know they are being returned to.
  window.addEventListener("popstate", () => returnTo(places.get(entryKey()) ?? 0), true);
  window.addEventListener(
    "scroll",
    () => {
      if (!returningToPlace()) rememberPlace(places, entryKey(), window.scrollY);
    },
    { passive: true },
  );
  for (const type of ["pointerdown", "wheel", "touchstart", "keydown", "click"]) {
    window.addEventListener(type, () => stopReturning?.(), { capture: true, passive: true });
  }
  window.addEventListener("pagehide", () => {
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify([...places]));
    } catch {
      // Storage unavailable: the reload starts at the top.
    }
  });

  // "manual" also turns off the browser's place on a reload, so keep that too.
  const arrival = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const left = places.get(entryKey());
  if (left && (arrival?.type === "reload" || arrival?.type === "back_forward")) returnTo(left, RELOAD_GIVE_UP_MS);
}
