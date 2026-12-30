/**
 * T592 / T618 (PR #520 retest, sim + partner, 2026-12-21): the phone inbox
 * shares the desktop's conversation addresses.
 *
 * #520 gave the desktop Messages page #/messages and #/messages/<id>, but
 * the phone shell's Messages screen never touched the address: it stayed
 * on #/overview (or kept an old thread id while another thread showed), so
 * a reload landed on the list and a copied link could open the wrong
 * conversation. The shell now writes the same addresses through the same
 * routeHash/parseRouteHash pair, and App's one `messageThreadId` (read from
 * the address on load, Back/Forward and pasted links) drives both layouts.
 *
 * Each shell screen is still one history entry with the screen in
 * history.state.mobileView (NAV-AUDIT 2026-12-01); these helpers decide
 * which ADDRESS that entry carries.
 */
import { parseRouteHash, PHONE_PERSON_SLUGS, PHONE_VIEW_SLUGS, routeHash } from "../../navigation/routes";
import { shellOwnsRoute } from "./desktopSwitch";

/** The address of the phone inbox: the list, or one conversation. */
export function messagesHash(threadId: string | null | undefined): string {
  return routeHash({ page: "Messages", threadId: threadId ?? undefined });
}

/**
 * The address a shell screen's history entry should carry, or undefined
 * to keep the current one.
 *
 *   - The Messages screen carries the inbox address (#/messages[/<id>]).
 *   - T658: a screen with its own address (PHONE_VIEW_SLUGS) carries it, and
 *     one about a person (PHONE_PERSON_SLUGS) carries the person too.
 *   - Leaving Messages or such a screen for one without an address gives the address back to the
 *     shell (the landing page), so a reload on Home is Home, not the inbox.
 *   - Every other move keeps the address: the shell may be standing over a
 *     desktop page's address (a window gone narrow), which must survive.
 */
export function shellEntryHash(input: {
  view: string;
  threadId: string | null;
  personId?: string | null;
  currentHash: string;
  homeHash: string;
}): string | undefined {
  const { view, threadId, personId, currentHash, homeHash } = input;
  if (view === "messages") return messagesHash(threadId);
  if (PHONE_PERSON_SLUGS[view] && personId) {
    return routeHash({ page: "Overview", shellView: view, individualId: personId });
  }
  if (PHONE_VIEW_SLUGS[view]) return routeHash({ page: "Overview", shellView: view });
  const current = parseRouteHash(currentHash);
  if (current?.shellView || shellOwnsRoute(current?.page)) return homeHash;
  return undefined;
}

/**
 * The history state of a conversation opened FROM the inbox list. The
 * thread's "‹ Conversations" button then steps back to that list entry
 * (like the system Back), instead of stacking a new list entry on top.
 */
export const OPENED_FROM_LIST = "fromList";

export function openedFromList(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === "object" &&
      (state as Record<string, unknown>).mobileView === "messages" &&
      (state as Record<string, unknown>)[OPENED_FROM_LIST] === true,
  );
}
