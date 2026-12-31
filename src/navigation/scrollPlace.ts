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
 *    time the page changes size, for as long as nobody has touched the page;
 *  - a link to another screen opens it at its top, once. The browser announces
 *    a followed link with the same popstate as Back, and holding the new page
 *    at its top undid the chart's own scroll to the section the link names;
 *  - a screen opened at one of its sections keeps that section in view the
 *    same way while the cards above it load (openAtSection);
 *  - a touch, click, wheel, key or any scroll not made here hands the
 *    page back to the person at once.
 *
 * There is no time limit. A limit of 6 s lost the place whenever the rows took
 * longer than that to arrive, and then noted the short page's top as the place.
 *
 * Entries are told apart by the Navigation API's key, which survives
 * replaceState (the shell rewrites addresses in place). Safari before 26.2 has
 * no Navigation API, so there each entry carries a key in its own state.
 */
import { pageMovesItself } from "../features/mobile/useScrollCollapse";

const STORE_KEY = "complyrer.scrollPlaces";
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

const ENTRY_KEY = "placeKey";

/** The key an entry carries in its state; its address when it has none. */
export function stateEntryKey(hash: string, state: unknown): string {
  const key =
    state && typeof state === "object" ? (state as Record<string, unknown>)[ENTRY_KEY] : undefined;
  return typeof key === "string" ? key : hash;
}

/** A new entry gets a new key; an entry rewritten in place keeps its own. */
export function keyEntries(history: History, newKey: () => string): void {
  const withKey = (state: unknown, key: string) => ({
    ...(state && typeof state === "object" ? state : {}),
    [ENTRY_KEY]: key,
  });
  const currentKey = () => {
    const state: unknown = history.state;
    const key = state && typeof state === "object" ? (state as Record<string, unknown>)[ENTRY_KEY] : undefined;
    return typeof key === "string" ? key : newKey();
  };
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = (state, unused, url) => push(withKey(state, newKey()), unused, url);
  history.replaceState = (state, unused, url) => replace(withKey(state, currentKey()), unused, url);
  // The entry the page arrived on.
  history.replaceState(history.state, "");
}

interface NavigationLike extends EventTarget {
  currentEntry?: { key?: string } | null;
}

function navigationApi(): NavigationLike | undefined {
  return (window as unknown as { navigation?: NavigationLike }).navigation;
}

function navigationKey(): string | undefined {
  return navigationApi()?.currentEntry?.key || undefined;
}

/**
 * Tells, during a popstate, whether a link just made this entry. Without the
 * Navigation API an entry the app has not keyed yet is one a link just made;
 * it is keyed here, so Back to it later is a return.
 */
export function watchOpenedByLink(history: History, navigation: EventTarget | undefined): () => boolean {
  if (!navigation) {
    return () => {
      const state = history.state as Record<string, unknown> | null;
      if (typeof state?.[ENTRY_KEY] === "string") return false;
      history.replaceState(state, "");
      return true;
    };
  }
  let opened = false;
  // Comes before the popstate of the same move.
  navigation.addEventListener("currententrychange", (event) => {
    opened = (event as Event & { navigationType?: string | null }).navigationType === "push";
  });
  return () => opened;
}

function entryKey(): string {
  return navigationKey() ?? stateEntryKey(window.location.hash, window.history.state);
}

/**
 * True while handling a move that Back or Forward made, not a followed link.
 * Read during popstate (installScrollPlace sets it first).
 */
export function movedByHistory(): boolean {
  return arrivedByHistory;
}
let arrivedByHistory = false;

/** The page is being kept somewhere until the person moves it. */
let hold: { stop: () => void; returning: boolean } | null = null;

/** True while Back/Forward is putting the page where the person left it. */
export function returningToPlace(): boolean {
  return hold?.returning ?? false;
}

/**
 * A screen that opens starts at its top, at once. Coming back to one with
 * Back or Forward is not opening it: the place it was left at wins.
 */
export function startAtTop(): void {
  if (returningToPlace()) return;
  hold?.stop();
  window.scrollTo({ top: 0, behavior: "instant" });
}

/**
 * Who moved the page while it is being returned to a place? `expected` is
 * where the app last put it. A page that got shorter is moved up to its new
 * end by the browser; anything else is the person (a scrollbar, or a screen
 * reader, which sends no touch or key).
 */
export function movedByPerson(y: number, expected: number, maxTop: number): boolean {
  if (Math.abs(y - expected) <= 1) return false;
  const shortened = y < expected && y >= maxTop - 1;
  return !shortened;
}

/**
 * Moves the page and says it was the app, so the phone navigation does not fold
 * as if the reader had scrolled down. Said only when the page did go down: said
 * without a move, it would be taken for the reader's next scroll, and a move up
 * brings a folded navigation back as it always has.
 */
function moveByApp(move: () => void): void {
  const from = window.scrollY;
  move();
  if (window.scrollY > from) pageMovesItself();
}

/** Moves the page now and at each change of its size, until the person moves it. */
function holdPage(move: () => void, returning: boolean, onRelease?: (top: number) => void): () => void {
  hold?.stop();
  let expected = window.scrollY;
  const settle = () => {
    moveByApp(move);
    expected = window.scrollY;
  };
  const onScroll = () => {
    const maxTop = document.documentElement.scrollHeight - window.innerHeight;
    if (movedByPerson(window.scrollY, expected, maxTop)) stop();
  };
  // Rows arriving above the view make the browser move the page itself (scroll
  // anchoring), which would read as the person's scroll. Off until handed back.
  const root = document.documentElement;
  root.style.overflowAnchor = "none";
  const resized = new ResizeObserver(settle);
  const stop = () => {
    // Already stopped: a screen that closes stops its hold again, and by then
    // the anchoring below belongs to the hold that took over (T837: Back from
    // a chart opened at a section left a slow list at its end).
    if (hold?.stop !== stop) return;
    resized.disconnect();
    root.style.overflowAnchor = "";
    window.removeEventListener("scroll", onScroll, true);
    hold = null;
    onRelease?.(expected);
  };
  hold = { stop, returning };
  // Capture: runs before the listener that notes places, so the person's own
  // scroll is noted from its first event.
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  // Observing also reports the first size, after the new screen is laid out.
  resized.observe(document.body);
  return stop;
}

function returnTo(top: number): void {
  holdPage(() => window.scrollTo({ top, behavior: "instant" }), true);
}

/**
 * Opens a screen at the section its address names. Coming back to the screen
 * is not opening it, so the place it was left at wins. Returns a stop.
 */
export function openAtSection(id: string): () => void {
  if (returningToPlace()) return () => {};
  return landOnSection(id);
}

/**
 * Jumps to a section the reader asked for and keeps it in view while the cards
 * above it load. One scroll was not enough: rows that arrived after it pushed
 * the section thousands of pixels down the page. The jump always happens, also
 * on a page Back has just returned to its place: it takes over from that, so
 * `onRelease` is never lost and the bar cannot go on naming a section the page
 * did not go to. Returns a stop.
 *
 * Every jump to a section goes through here (T817): the chart's section bar
 * and its in-page links scrolled once on their own, and cards still loading
 * above pushed the section away while the bar went on naming it. `section` is
 * an element id, or a function that finds the element. `onRelease` gets the
 * place the app last put the page when it is handed back.
 */
export function landOnSection(
  section: string | (() => Element | null | undefined),
  onRelease?: (top: number) => void,
): () => void {
  const find = typeof section === "string" ? () => document.getElementById(section) : section;
  const move = () => find()?.scrollIntoView({ behavior: "instant", block: "start" });
  // Now, so what follows (focus, a phone jump's own gap) sees it in place.
  moveByApp(move);
  if (typeof ResizeObserver === "undefined") {
    onRelease?.(window.scrollY);
    return () => {};
  }
  return holdPage(move, false, onRelease);
}

/** Installed once, before the app renders. */
export function installScrollPlace(): void {
  if (!("scrollRestoration" in window.history) || typeof ResizeObserver === "undefined") return;
  window.history.scrollRestoration = "manual";
  let made = 0;
  const arrived = Date.now().toString(36);
  if (!navigationKey()) keyEntries(window.history, () => `${arrived}-${(made += 1)}`);
  let places = new Map<string, number>();
  try {
    places = readPlaces(window.sessionStorage.getItem(STORE_KEY));
  } catch {
    // Storage unavailable: places last until the next reload.
  }

  // First in line (capture), so the screens that render because of this same
  // event already know they are being returned to.
  const openedByLink = watchOpenedByLink(window.history, navigationKey() ? navigationApi() : undefined);
  window.addEventListener(
    "popstate",
    () => {
      arrivedByHistory = !openedByLink();
      if (!arrivedByHistory) {
        hold?.stop();
        startAtTop();
      } else returnTo(places.get(entryKey()) ?? 0);
    },
    true,
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!returningToPlace()) rememberPlace(places, entryKey(), window.scrollY);
    },
    { passive: true },
  );
  for (const type of ["pointerdown", "wheel", "touchstart", "keydown", "click"]) {
    window.addEventListener(type, () => hold?.stop(), { capture: true, passive: true });
  }
  const store = () => {
    try {
      window.sessionStorage.setItem(STORE_KEY, JSON.stringify([...places]));
    } catch {
      // Storage unavailable: the reload starts at the top.
    }
  };
  window.addEventListener("pagehide", store);
  // A phone can drop a page in the background without a pagehide.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") store();
  });

  // "manual" also turns off the browser's place on a reload, so keep that too.
  const arrival = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const left = places.get(entryKey());
  if (left && (arrival?.type === "reload" || arrival?.type === "back_forward")) returnTo(left);
}
