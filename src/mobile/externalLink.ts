import { isNativeApp, openExternal } from "./native";

type LinkClick = {
  defaultPrevented: boolean;
  preventDefault: () => void;
};

/**
 * Click handler for a link to a page outside the app.
 *
 * Website: does nothing, so the browser follows the real link
 * (`target="_blank"`, a new tab — the same place openExternal sends it).
 * Phone app: stops the web view navigating and opens the page in the
 * in-app browser instead, so the user is never thrown out to Safari.
 *
 * Returns true when the click was taken over.
 */
export function handleExternalLinkClick(
  event: LinkClick,
  href: string,
  open: (url: string) => Promise<void> = openExternal,
): boolean {
  if (event.defaultPrevented || !isNativeApp()) return false;
  event.preventDefault();
  void open(href).catch(() => {});
  return true;
}
