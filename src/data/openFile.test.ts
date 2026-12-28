import { describe, it, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

/**
 * T29 (2026-12-07): Print broke every later PDF download and nav click
 * until a reload. printBlob printed through a hidden iframe on the
 * app's own tab — the browser's print dialog is modal to that tab, so
 * clicks were swallowed while it was up — and removed the iframe on a
 * blind 2-second timer while the dialog was still open on it.
 *
 * These tests pin the print path's lifecycle:
 * - it prints in its own tab, so the app's tab is never under the dialog;
 * - when the browser refuses that tab, nothing prints and the person is
 *   told so (the old in-page fallback froze the app the same way);
 * - a browser with no PDF viewer gets a named download, not a stray one;
 * - print → download → download leaves every download working.
 */

describe("openFile print path (T29)", () => {
  let dom: JSDOM;
  let mod: typeof import("./openFile");
  let created: string[];
  let revoked: string[];
  let opened: string[];
  let openResult: () => unknown;
  let anchorClicks: Array<{ download: string; href: string }>;
  let urlCount = 0;
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;

  const setGlobal = (name: string, value: unknown) => {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  const setPdfViewer = (enabled: boolean | undefined) => {
    Object.defineProperty(dom.window.navigator, "pdfViewerEnabled", { value: enabled, configurable: true });
  };
  const pdf = () => new Blob(["%PDF-1.7"], { type: "application/pdf" });
  const frames = () => Array.from(document.querySelectorAll("iframe"));

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body><button id='print'>Print</button></body></html>", {
      pretendToBeVisual: true,
    });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    URL.createObjectURL = () => {
      const url = `blob:test/${++urlCount}`;
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => void revoked.push(url);
    dom.window.open = ((url: string) => {
      opened.push(url);
      return openResult();
    }) as typeof window.open;
    dom.window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      anchorClicks.push({ download: this.download, href: this.getAttribute("href") ?? "" });
    };
    mod = await import("./openFile");
  });

  after(() => {
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
    dom.window.close();
  });

  beforeEach(() => {
    created = [];
    revoked = [];
    opened = [];
    anchorClicks = [];
    urlCount = 0;
    openResult = () => null;
    setPdfViewer(true);
    mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  });

  afterEach(() => {
    mod.endPrintSession();
    mock.timers.reset();
  });

  function fakeTab(url: () => string, readyState = "complete") {
    const tab = {
      closed: false,
      printed: 0,
      focus() {},
      print() {
        tab.printed += 1;
      },
      get location() {
        return { href: url() };
      },
      document: { readyState },
    };
    return tab;
  }

  it("prints in its own tab, once, after the PDF has loaded — no frame on the app's tab", () => {
    let href = "about:blank";
    const tab = fakeTab(() => href);
    openResult = () => tab;

    assert.equal(mod.printBlob("Report.pdf", pdf()), "print");
    assert.deepEqual(opened, ["blob:test/1"]);
    assert.equal(frames().length, 0, "the app's tab gets no print frame");

    mock.timers.tick(300);
    assert.equal(tab.printed, 0, "not printed before the PDF is in the tab");
    href = "blob:test/1";
    mock.timers.tick(100);
    assert.equal(tab.printed, 1);
    mock.timers.tick(5_000);
    assert.equal(tab.printed, 1, "the dialog is opened exactly once");
  });

  it("gives up waiting on a tab that never loads, and on one that was closed", () => {
    const tab = fakeTab(() => "about:blank");
    openResult = () => tab;
    mod.printBlob("Report.pdf", pdf());
    mock.timers.tick(25_000);
    assert.equal(tab.printed, 0);
    const closedTab = fakeTab(() => "blob:test/2");
    closedTab.closed = true;
    openResult = () => closedTab;
    mod.printBlob("Report.pdf", pdf());
    mock.timers.tick(1_000);
    assert.equal(closedTab.printed, 0);
  });

  it("print page refused: nothing prints on the app's own tab, and it says so", () => {
    openResult = () => null;
    assert.equal(mod.printBlob("Report.pdf", pdf()), "blocked");
    mock.timers.tick(25_000);
    assert.equal(frames().length, 0, "a print dialog on the app's tab is what froze it");
    assert.deepEqual(revoked, created, "the unused file is let go");
  });

  it("the next print (or an explicit end) tears the last one down completely", () => {
    const first = fakeTab(() => "about:blank");
    openResult = () => first;
    mod.printBlob("One.pdf", pdf());
    mod.printBlob("Two.pdf", pdf());
    assert.deepEqual(revoked, ["blob:test/1"]);
    mod.endPrintSession();
    mock.timers.tick(1_000);
    assert.deepEqual(revoked, ["blob:test/1", "blob:test/2"]);
    assert.equal(first.printed, 0, "an ended session stops waiting on its tab");
  });

  it("no PDF viewer: a named download instead of a stray one, nothing left behind", () => {
    setPdfViewer(false);
    assert.equal(mod.printBlob("Compliance report.pdf", pdf()), "download");
    assert.deepEqual(opened, []);
    assert.equal(frames().length, 0);
    assert.deepEqual(anchorClicks, [{ download: "Compliance report.pdf", href: "blob:test/1" }]);
  });

  it("print → download → download again: every download still fires", async () => {
    for (const [result, outcome] of [[() => fakeTab(() => "blob:test/1"), "print"], [() => null, "blocked"]] as const) {
      anchorClicks = [];
      openResult = result;
      assert.equal(await mod.openPrintable("Report.pdf", pdf(), "print", undefined), outcome);
      assert.equal(await mod.openPrintable("Report.pdf", pdf(), "download"), "download");
      assert.equal(await mod.openPrintable("Report.pdf", pdf(), "download"), "download");
      assert.deepEqual(
        anchorClicks.map((click) => click.download),
        ["Report.pdf", "Report.pdf"],
      );
      mod.endPrintSession();
    }
  });

  it("T785: a tab opened with the click shows it is preparing, then prints the file", () => {
    let href = "about:blank";
    const tab = { ...fakeTab(() => href), document: dom.window.document.implementation.createHTMLDocument(""), closed: false };
    Object.defineProperty(tab, "location", { value: { get href() { return href; }, replace: (url: string) => { href = url; } } });
    openResult = () => tab;
    const early = mod.openPrintTab();
    assert.deepEqual(opened, [""], "asked for while the click still counts");
    assert.match(tab.document.body.textContent ?? "", /Preparing your document/);
    Object.defineProperty(tab, "document", { value: { readyState: "complete" } });
    assert.equal(mod.printBlob("Plan.pdf", pdf(), early), "print");
    assert.equal(href, "blob:test/1");
    assert.deepEqual(opened, [""], "no second tab");
    mock.timers.tick(200);
    assert.equal(frames().length, 0);
  });

  it("T785: a refused or closed print tab says so and never prints through a hidden frame", () => {
    openResult = () => null;
    assert.equal(mod.printBlob("Plan.pdf", pdf(), mod.openPrintTab()), "blocked");
    assert.equal(mod.printBlob("Plan.pdf", pdf(), { closed: true } as Window), "closed");
    assert.equal(frames().length, 0);
    assert.deepEqual(created, []);
    assert.match(mod.printableDoneMessage("print", "blocked"), /^Nothing was printed\. .*blocked.*Download/);
    assert.match(mod.printableDoneMessage("print", "closed"), /^Nothing was printed\. .*closed/);
  });

  it("T785: no tab is opened where PDFs can only be downloaded", () => {
    setPdfViewer(false);
    assert.equal(mod.openPrintTab(), undefined);
    assert.deepEqual(opened, []);
  });

  /** A tab as openPrintTab() needs it: a page to write in, and an address to replace. */
  function preparingTab() {
    let href = "about:blank";
    const tab = {
      ...fakeTab(() => href),
      document: dom.window.document.implementation.createHTMLDocument(""),
      close() { tab.closed = true; },
      location: { get href() { return href; }, replace: (url: string) => { href = url; } },
    };
    return tab;
  }

  describe("runPrintable: the one way a screen prints", () => {
    it("asks for the print page before the file is made, then sends the file there", async () => {
      const tab = preparingTab();
      openResult = () => tab;
      const result = await mod.runPrintable("print", async () => {
        assert.deepEqual(opened, [""], "asked for while the click still counts");
        return { name: "Plan.pdf", blob: pdf() };
      });
      assert.equal(result?.outcome, "print");
      assert.equal(tab.location.href, "blob:test/1");
      assert.equal(tab.closed, false);
    });

    it("a refused print page is a failure that says so, and the file is never made", async () => {
      openResult = () => null;
      let made = 0;
      const make = async () => { made += 1; return { name: "Plan.pdf", blob: pdf() }; };
      await assert.rejects(mod.runPrintable("print", make), /^Error: Nothing was printed\. .*blocked.*press Download/);
      assert.equal(made, 0);
      assert.equal(frames().length, 0);
    });

    it("does not point to a Download button where there is none", async () => {
      openResult = () => null;
      await assert.rejects(
        mod.runPrintable("print", async () => ({ name: "Plan.pdf", blob: pdf() }), { hasDownload: false }),
        (error: Error) => /^Nothing was printed\..*Allow pop-ups/.test(error.message) && !/Download/.test(error.message),
      );
    });

    it("closes the waiting page when the file cannot be made, and keeps the reason", async () => {
      const tab = preparingTab();
      openResult = () => tab;
      await assert.rejects(
        mod.runPrintable("print", async () => { throw new Error("That file is not stored yet."); }),
        /That file is not stored yet\./,
      );
      assert.equal(tab.closed, true);
    });

    it("closes the waiting page when there turns out to be nothing to print", async () => {
      const tab = preparingTab();
      openResult = () => tab;
      assert.equal(await mod.runPrintable("print", () => null), null);
      assert.equal(tab.closed, true);
    });

    it("a print page closed while the file was made is a failure that says so", async () => {
      const tab = preparingTab();
      openResult = () => tab;
      await assert.rejects(
        mod.runPrintable("print", async () => { tab.closed = true; return { name: "Plan.pdf", blob: pdf() }; }),
        /Nothing was printed\. .*closed/,
      );
    });

    it("also raises a notice where the screen's error line may be out of view, for a refusal only", async () => {
      const { appToaster } = await import("../components/AppToast");
      const original = appToaster.error;
      const notices: string[] = [];
      appToaster.error = ((message: string) => { notices.push(message); return "t"; }) as typeof appToaster.error;
      try {
        openResult = () => null;
        const make = async () => ({ name: "Plan.pdf", blob: pdf() });
        await assert.rejects(mod.runPrintable("print", make));
        assert.deepEqual(notices, []);
        await assert.rejects(mod.runPrintable("print", make, { toast: true }));
        assert.equal(notices.length, 1);
        assert.match(notices[0], /^Nothing was printed\./);
        openResult = () => preparingTab();
        await assert.rejects(mod.runPrintable("print", async () => { throw new Error("Not stored."); }, { toast: true }));
        assert.equal(notices.length, 1);
      } finally {
        appToaster.error = original;
      }
    });

    it("a download asks for no page", async () => {
      openResult = () => null;
      const result = await mod.runPrintable("download", async () => ({ name: "Plan.pdf", blob: pdf() }));
      assert.equal(result?.outcome, "download");
      assert.deepEqual(opened, []);
      assert.deepEqual(anchorClicks.map((click) => click.download), ["Plan.pdf"]);
    });
  });

  it("says what really happened", () => {
    assert.equal(mod.printableDoneMessage("download", "download"), "Downloaded.");
    assert.match(mod.printableDoneMessage("print", "print"), /^Opened for printing\. If no print window appeared, print from the page that opened\.$/);
    assert.match(mod.printableDoneMessage("print", "download"), /^Downloaded — .*print it from the downloaded file\.$/);
  });
});
