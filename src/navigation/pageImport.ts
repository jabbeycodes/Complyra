import { lazy } from "react";

const ENTRY = 'script[type="module"][src]';
const entryOf = (doc: Document) => doc.querySelector(ENTRY)?.getAttribute("src") ?? null;

/** Whether the host now serves a different build from the one this tab runs. */
async function newBuildIsLive(): Promise<boolean> {
  try {
    const response = await fetch(import.meta.env.BASE_URL, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return false;
    const live = entryOf(new DOMParser().parseFromString(await response.text(), "text/html"));
    return live !== null && live !== entryOf(document);
  } catch {
    return false;
  }
}

/**
 * React.lazy for a page (F-615-1). A deploy replaces every page's file, so a
 * tab opened before it cannot load a page it has not visited yet, and that
 * crashed the whole app. When a newer build is live, reload into it: the
 * address already names the page, so the person lands where they were going.
 *
 * Any other failure (no connection) still reaches the ErrorBoundary. Reloading
 * only for a different build is also what stops a reload loop.
 *
 * For pages only. Vite's app-wide `vite:preloadError` event would also reload
 * when a PDF builder fails to load, in the middle of a form.
 */
export const lazyPage: typeof lazy = (load) =>
  lazy(async () => {
    try {
      return await load();
    } catch (error) {
      if (!(await newBuildIsLive())) throw error;
      window.location.reload();
      // Keep the page's loading state up until the reload takes over.
      return new Promise<never>(() => {});
    }
  });
