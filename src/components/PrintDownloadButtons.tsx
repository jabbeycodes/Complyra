import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { openPrintable, openPrintTab, printableDoneMessage, printableWithin } from "../data/openFile";
import "./printDownload.css";

/**
 * Print and Download for one printable, with a line that says what
 * happened. The file is made (or fetched) only when a button is pressed.
 */
export default function PrintDownloadButtons({ what, load, className = "button", disabled = false }: {
  /** Names the printable for screen readers: "Print {what}". */
  what: string;
  /** `note` is said beside the result: something to check about the file (T785). */
  load: () => Promise<{ name: string; blob: Blob; note?: string | null }>;
  className?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");

  async function run(mode: "print" | "download") {
    setBusy(true);
    setDone("");
    setError("");
    const tab = mode === "print" ? openPrintTab() : undefined;
    try {
      if (tab === null) throw new Error(printableDoneMessage(mode, "blocked"));
      const file = await printableWithin(load);
      const outcome = await openPrintable(file.name, file.blob, mode, tab);
      const message = [printableDoneMessage(mode, outcome), file.note].filter(Boolean).join(" ");
      if (outcome === "closed") setError(message);
      else setDone(message);
    } catch (failure) {
      tab?.close();
      setError(failure instanceof Error && failure.message ? failure.message : "That file could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} aria-label={`Print ${what}`}
        onClick={() => void run("print")}>
        <Printer size={18} aria-hidden="true" /> Print
      </button>
      <button type="button" className={className} disabled={disabled || busy} aria-label={`Download ${what}`}
        onClick={() => void run("download")}>
        <Download size={18} aria-hidden="true" /> Download
      </button>
      {done && <span className="print-download-note" role="status">{done}</span>}
      {error && <span className="print-download-note" role="alert">{error}</span>}
    </>
  );
}
