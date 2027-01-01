/**
 * Unsaved typing and the ways out of a page. A form that uses useLeaveCheck
 * puts its question here, and every move that would take the page away goes
 * through it: the app's own (leavePage, askFirst) and the browser's Back,
 * Forward and followed addresses (installLeaveGuard). The idle sign-out never
 * asks: records must leave an unattended screen.
 */
import { PAGE_OVER_SHELL } from "../features/mobile/desktopSwitch";
import { isStandaloneHash, parseRouteHash } from "./routes";

export interface PageGuard {
  /** Something typed is unsaved, or is being saved right now. */
  holds: boolean;
  /** Asks (or waits for the save), then runs `go`. */
  leave: (go: () => void) => unknown;
}

/** One entry per form on the page; its content is renewed at each render. */
export const pageGuards = new Set<{ current: PageGuard }>();

const holding = () => [...pageGuards].some((guard) => guard.current.holds);

/**
 * Asks each form on the page that holds something, one after the other, then
 * runs `go`. A chart can hold a shift note and a tracker entry at once, and
 * giving up one is no answer for the other. False when nothing is held.
 */
function askEach(go: () => void): boolean {
  const passed = new Set<object>();
  const next = () => {
    const guard = [...pageGuards].find((each) => each.current.holds && !passed.has(each));
    if (!guard) return withoutAsking(go);
    passed.add(guard);
    guard.current.leave(next);
  };
  if (!holding()) return false;
  next();
  return true;
}

let answered = false;

/** Runs a move already answered for, or one the form makes itself once saved. */
export function withoutAsking(go: () => void): void {
  const before = answered;
  answered = true;
  try {
    go();
  } finally {
    answered = before;
  }
}

/**
 * For a function that changes the page, before it changes anything: true means
 * the person is being asked, and `again` runs if they choose to leave.
 */
export function askFirst(again: () => void): boolean {
  return !answered && askEach(again);
}

/** Runs `go` at once when nothing would be lost, or once the person agrees. */
export function leavePage(go: () => void): void {
  if (!askFirst(go)) go();
}

/** The phone's own screens share addresses; their history entries name them. */
function screenOf(state: unknown): unknown {
  const entry = state as { mobileView?: string; [PAGE_OVER_SHELL]?: boolean } | null;
  return entry?.mobileView ?? (entry?.[PAGE_OVER_SHELL] ? PAGE_OVER_SHELL : undefined);
}

/** Whether an address takes away the page that `pageHash` names. */
function changesPage(pageHash: string, hash: string): boolean {
  if (hash === pageHash) return false;
  const next = parseRouteHash(hash);
  if (!next) {
    // As App reads it: nothing, or a section on screen, stays on the page.
    const raw = decodeURIComponent(hash.slice(1));
    return raw !== "" && (isStandaloneHash(hash) || !document.getElementById(raw));
  }
  const now = parseRouteHash(pageHash);
  return (["page", "shellView", "individualId", "siteId", "reportId"] as const).some((key) => now?.[key] !== next[key]);
}

/**
 * Back, Forward and a typed address have already changed the address when the
 * page hears of them, and cannot be cancelled in every browser. So the entry
 * the person was on is put back on top while they are asked, and Discard goes
 * back to where they were going. Installed once, before any other listener.
 */
export function installLeaveGuard(): void {
  const { history, location } = window;
  let here = { href: location.href, state: history.state as unknown };
  // A section's own address (#section) does not name the page it is on.
  let pageHash = location.hash;
  const note = () => {
    here = { href: location.href, state: history.state };
    if (parseRouteHash(location.hash)) pageHash = location.hash;
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const write = history[name].bind(history);
    history[name] = (...entry) => {
      write(...entry);
      note();
    };
  }
  let agreed = false;
  // A move held at popstate still announces its hashchange afterwards.
  let held: string | null = null;
  const onMove = (event: Event) => {
    if (event.type === "hashchange" && held !== null && (event as HashChangeEvent).newURL === held) {
      held = null;
      event.stopImmediatePropagation();
      return;
    }
    const screen = screenOf(history.state);
    const leaves = changesPage(pageHash, location.hash) || (screen !== undefined && screen !== screenOf(here.state));
    if (agreed || !leaves || !holding()) {
      agreed = false;
      note();
      return;
    }
    event.stopImmediatePropagation();
    held = event.type === "popstate" ? location.href : null;
    history.pushState(here.state, "", here.href);
    askEach(() => {
      agreed = true;
      history.back();
    });
  };
  window.addEventListener("popstate", onMove, true);
  window.addEventListener("hashchange", onMove, true);
}
