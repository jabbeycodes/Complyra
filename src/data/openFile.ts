import { isNativeApp } from "../mobile/native";
import { settleWithin } from "./settleWithin";

/** T701: how long a printout may take to make. Past this the button comes back and says so. */
export const PRINT_LIMIT_MS = 45_000;
export const PRINT_SLOW_MESSAGE =
  "This is taking too long to make, so it was stopped. Nothing was printed. Check your connection and try again.";

/**
 * Make a printable, with an end to the wait. A request that never answered
 * used to leave the button on "Preparing…" until the page was reloaded. Only
 * the making is timed: the print window stays open as long as the person
 * needs it. A late file is dropped, so nothing prints by surprise.
 */
export function printableWithin<T>(make: () => Promise<T>): Promise<T> {
  return settleWithin(make(), PRINT_LIMIT_MS, PRINT_SLOW_MESSAGE);
}

/** Phone app: hand the file to the system share sheet (save, print, send). */
async function shareNative(name: string, blob: Blob) {
  try {
    const { shareFile } = await import("../mobile/nativeFiles");
    await shareFile(name, blob);
  } catch (err) {
    // T546: say why, so a failure on a phone can be diagnosed from the toast.
    const reason = err instanceof Error && err.message ? ` (${err.message})` : "";
    const { showToast } = await import("../components/AppToast");
    showToast(`Could not open that file${reason}.`, { variant: "error" });
  }
}

/** View a file: a new tab on the website, the share sheet in the phone app. */
export function openBlob(name: string, blob: Blob) {
  if (isNativeApp()) return void shareNative(name, blob);
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadBlob(name: string, blob: Blob) {
  if (isNativeApp()) return void shareNative(name, blob);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // Attach before clicking: some browsers ignore a click on a detached
  // link, and the download silently never starts (X10).
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/*
 * Printing a PDF (T29, 2026-12-07).
 *
 * The browser's print dialog is modal to the tab it opens on. The old
 * printBlob printed through a hidden iframe on the app's own tab, so
 * until that dialog was dismissed every click in the app — Download
 * PDF, the nav — was swallowed with no error, and it then removed the
 * iframe on a blind 2-second timer while the dialog was still open on
 * it, cutting the dialog off from its document. When the dialog was not
 * in view the app looked alive but did nothing until a reload.
 *
 * Now a file prints in its own tab, and only there, so the app's tab is
 * never put under the dialog. If the browser refuses the new tab (pop-up
 * blocking), nothing prints and the person is told why: the in-page frame
 * that used to be the fallback froze the app in the same way while the
 * screen said "Opened for printing". A browser that downloads PDFs instead
 * of showing them gets a properly named download instead of a stray one.
 *
 * Screens print through runPrintable() (or PrintDownloadButtons, which uses
 * it): it asks for the tab in the click and turns a refusal into an error.
 */

/** Whatever the current print set up; torn down before the next one. */
let printTeardown: (() => void) | null = null;

/** Tear down the last print's timers / blob URL, if any. */
export function endPrintSession() {
  const teardown = printTeardown;
  printTeardown = null;
  teardown?.();
}

/** How long the print tab is given to load before it is left to the person. */
const PRINT_TAB_LOAD_MS = 20_000;
/** The print tab's PDF stays readable this long (the person may print it again). */
const PRINT_TAB_URL_MS = 10 * 60_000;

function printInTab(tab: Window, url: string) {
  const started = Date.now();
  const revoke = setTimeout(() => URL.revokeObjectURL(url), PRINT_TAB_URL_MS);
  const stopPolling = () => clearInterval(poll);
  const poll = setInterval(() => {
    let ready = false;
    try {
      if (tab.closed || Date.now() - started > PRINT_TAB_LOAD_MS) return stopPolling();
      ready = tab.location.href === url && tab.document.readyState === "complete";
    } catch {
      // Not scriptable: the PDF is open in its own viewer, which has a print button.
      return stopPolling();
    }
    if (!ready) return;
    stopPolling();
    try {
      tab.focus();
      tab.print();
    } catch {
      // The tab still shows the PDF; the person prints it from the viewer.
    }
  }, 100);
  printTeardown = () => {
    stopPolling();
    clearTimeout(revoke);
    URL.revokeObjectURL(url);
  };
}

/**
 * T785: open the print tab while the click still counts. A browser refuses a
 * tab asked for more than a few seconds after the click, so a file that was
 * slow to fetch would have no page to print on. The tab says what it is waiting for.
 * Returns null when the browser refused it, undefined where none is needed.
 */
export function openPrintTab(): Window | null | undefined {
  if (isNativeApp() || navigator.pdfViewerEnabled === false) return undefined;
  const tab = window.open("", "_blank");
  if (tab) {
    tab.document.title = "Preparing your document";
    tab.document.body.textContent = "Preparing your document for printing…";
    tab.document.body.style.cssText = "margin:3rem;font:1.25rem sans-serif;color:#241e18;background:#fff";
  }
  return tab;
}

/** What became of a print: "blocked" and "closed" mean there is no print tab, so nothing printed. */
export type PrintOutcome = "print" | "download" | "blocked" | "closed";

/**
 * Print a PDF without leaving the app's tab under the print dialog.
 * Returns "download" when the browser can only download PDFs (the file
 * was downloaded under its name for the person to print from there).
 * Pass the tab from openPrintTab() when the file is made after the click.
 */
export function printBlob(name: string, blob: Blob, early?: Window | null): PrintOutcome {
  endPrintSession();
  if (early === null) return "blocked";
  if (early?.closed) return "closed";
  if (typeof navigator !== "undefined" && navigator.pdfViewerEnabled === false) {
    downloadBlob(name, blob);
    return "download";
  }
  const url = URL.createObjectURL(blob);
  early?.location.replace(url);
  const tab = early ?? window.open(url, "_blank");
  if (!tab) {
    URL.revokeObjectURL(url);
    return "blocked";
  }
  printInTab(tab, url);
  return "print";
}

/** Pages in a PDF this app made; null for an uploaded file that hides its page list. */
export async function pdfPageCount(blob: Blob): Promise<number | null> {
  if (blob.type && blob.type !== "application/pdf") return null;
  return (await blob.text()).match(/\/Type\s*\/Page\b(?!s)/g)?.length || null;
}

/**
 * The confirmation line for a Download / Print button, by what really happened.
 * `hasDownload` is false on a screen with no Download button to point to.
 */
export function printableDoneMessage(mode: "download" | "print", outcome: PrintOutcome, hasDownload = true) {
  if (mode === "download") return "Downloaded.";
  if (outcome === "blocked") {
    const allow = "Nothing was printed. Your browser blocked the print page. Allow pop-ups for this site and press Print again";
    return hasDownload ? `${allow}, or press Download and print the saved file.` : `${allow}.`;
  }
  if (outcome === "closed") {
    return "Nothing was printed. The print page was closed before the document was ready. Press Print to try again.";
  }
  return outcome === "print"
    ? "Opened for printing. If no print window appeared, print from the page that opened."
    : "Downloaded — this browser saves PDFs instead of showing them, so print it from the downloaded file.";
}

/**
 * Print or download a generated PDF. Print must be handed the tab from
 * openPrintTab(), so screens use runPrintable() below instead of this.
 *
 * Website: Print opens the browser's print dialog (printBlob), Download
 * saves the file. Phone app (T546): a web view can neither print nor
 * download a blob, so the file is written to the app cache and Print opens
 * the system print dialog on it (falling back to the share sheet), and
 * Download opens the share sheet. The phone path is awaited and a failure
 * is thrown AND toasted — the caller's error line may be scrolled out of
 * view, and a Print tap must never look dead.
 */
export function openPrintable(name: string, blob: Blob, mode: "download"): Promise<PrintOutcome>;
export function openPrintable(name: string, blob: Blob, mode: "download" | "print", early: Window | null | undefined): Promise<PrintOutcome>;
export async function openPrintable(
  name: string,
  blob: Blob,
  mode: "download" | "print",
  early?: Window | null,
): Promise<PrintOutcome> {
  if (!isNativeApp()) {
    if (mode === "print") return printBlob(name, blob, early);
    downloadBlob(name, blob);
    return "download";
  }
  try {
    const files = await import("../mobile/nativeFiles");
    if (mode === "print") {
      await files.printFile(name, blob);
      return "print";
    }
    await files.shareFile(name, blob);
    return "download";
  } catch (err) {
    const reason = err instanceof Error && err.message ? err.message : "unknown error";
    const message = `Could not open ${mode === "print" ? "printing" : "the file"}: ${reason}`;
    const { showToast } = await import("../components/AppToast");
    showToast(message, { variant: "error" });
    throw new Error(message);
  }
}

/** Long enough to read the two sentences without hurry; it can be closed sooner. */
const REFUSED_NOTICE_MS = 20_000;

export type Printable = { name: string; blob: Blob };

/** A stored file, or a failure in plain words when nothing is stored. */
export function storedFile<T>(file: T | null | undefined, missing = "That file is not stored yet."): T {
  if (!file) throw new Error(missing);
  return file;
}

/**
 * Print or download from a button: the one way a screen does it.
 *
 * Print asks for its tab first, while the click still counts, then makes the
 * file and hands it over. When there is no tab (blocked, or closed while
 * waiting) nothing was printed, and this fails with a message that says so and
 * why, for the screen to show where it shows its other errors. `make` may
 * return null when there turns out to be nothing to open. `toast` also raises
 * the refusal as a notice, for a screen whose error line may be scrolled out
 * of view.
 */
export async function runPrintable<T extends Printable>(
  mode: "download" | "print",
  make: () => T | null | Promise<T | null>,
  { hasDownload = true, toast = false }: { hasDownload?: boolean; toast?: boolean } = {},
): Promise<{ outcome: "print" | "download"; file: T } | null> {
  const refused = async (outcome: "blocked" | "closed") => {
    const message = printableDoneMessage(mode, outcome, hasDownload);
    if (toast) {
      const { showToast } = await import("../components/AppToast");
      showToast(message, { variant: "error", duration: REFUSED_NOTICE_MS });
    }
    return new Error(message);
  };
  const tab = mode === "print" ? openPrintTab() : undefined;
  if (tab === null) throw await refused("blocked");
  try {
    const file = await printableWithin(async () => make());
    if (!file) {
      tab?.close();
      return null;
    }
    const outcome = await openPrintable(file.name, file.blob, mode, tab);
    if (outcome === "blocked" || outcome === "closed") {
      throw await refused(outcome);
    }
    return { outcome, file };
  } catch (failure) {
    tab?.close();
    throw failure;
  }
}
