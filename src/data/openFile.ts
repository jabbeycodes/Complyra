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
  link.click();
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
 * Now the PDF prints in its own tab, so the app's tab is never put
 * under the dialog. If the browser refuses the new tab (pop-up
 * blocking), the in-page frame is the fallback, and it is kept until
 * the person is back in the app (their next click or key press) or the
 * next print — never torn down under an open dialog. A browser that
 * downloads PDFs instead of showing them cannot print one in-page at
 * all; it gets a properly named download instead of a stray one.
 */

/** Whatever the current print set up; torn down before the next one. */
let printTeardown: (() => void) | null = null;

/** Tear down the last print's frame / timers / blob URL, if any. */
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

function printInFrame(url: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  const returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  frame.src = url;
  frame.onload = () => {
    // Print once: some viewers fire load again; never re-open the dialog.
    frame.onload = null;
    try {
      frame.contentWindow?.print();
    } catch {
      endPrintSession();
    }
  };
  // The dialog is modal, so no click or key press reaches the app while
  // it is open: the first one that does means the person is back.
  const back = (event: Event) => {
    if (event.isTrusted) endPrintSession();
  };
  document.addEventListener("pointerdown", back, true);
  document.addEventListener("keydown", back, true);
  printTeardown = () => {
    document.removeEventListener("pointerdown", back, true);
    document.removeEventListener("keydown", back, true);
    frame.onload = null;
    const focusWasInFrame = document.activeElement === frame;
    frame.remove();
    URL.revokeObjectURL(url);
    if (focusWasInFrame && returnFocusTo?.isConnected) returnFocusTo.focus();
  };
  document.body.appendChild(frame);
}

/**
 * T785: open the print tab while the click still counts. A browser refuses a
 * tab asked for more than a few seconds after the click, so a file that was
 * slow to fetch fell back to the hidden frame, which left the app stuck under
 * a print dialog nobody could see. The tab says what it is waiting for.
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
export function printBlob(name: string, blob: Blob): "print" | "download";
export function printBlob(name: string, blob: Blob, early: Window | null | undefined): PrintOutcome;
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
  if (tab) printInTab(tab, url);
  else printInFrame(url);
  return "print";
}

/** Pages in a PDF this app made; null for an uploaded file that hides its page list. */
export async function pdfPageCount(blob: Blob): Promise<number | null> {
  if (blob.type && blob.type !== "application/pdf") return null;
  return (await blob.text()).match(/\/Type\s*\/Page\b(?!s)/g)?.length || null;
}

/** The confirmation line for a Download / Print button, by what really happened. */
export function printableDoneMessage(mode: "download" | "print", outcome: PrintOutcome) {
  if (mode === "download") return "Downloaded.";
  if (outcome === "blocked") {
    return "Nothing was printed. Your browser blocked the print page. Allow pop-ups for this site and press Print again, or press Download and print the saved file.";
  }
  if (outcome === "closed") {
    return "Nothing was printed. The print page was closed before the document was ready. Press Print to try again.";
  }
  return outcome === "print"
    ? "Opened for printing. If no print window appeared, print from the page that opened."
    : "Downloaded — this browser saves PDFs instead of showing them, so print it from the downloaded file.";
}

/**
 * Print or download a generated PDF.
 *
 * Website: Print opens the browser's print dialog (printBlob), Download
 * saves the file. Phone app (T546): a web view can neither print nor
 * download a blob, so the file is written to the app cache and Print opens
 * the system print dialog on it (falling back to the share sheet), and
 * Download opens the share sheet. The phone path is awaited and a failure
 * is thrown AND toasted — the caller's error line may be scrolled out of
 * view, and a Print tap must never look dead.
 */
export function openPrintable(name: string, blob: Blob, mode: "download" | "print"): Promise<"print" | "download">;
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
