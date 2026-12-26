import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { printableDoneMessage, runPrintable } from "../data/openFile";
import "./printDownload.css";

/**
 * Print and Download for one printable, with a line that says what
 * happened. The file is made (or fetched) only when a button is pressed.
 */
export default function PrintDownloadButtons({ what, load, className = "button", disabled = false, printOnly = false, printLabel = "Print" }: {
  /** Names the printable for screen readers: "Print {what}". */
  what: string;
  /** `note` is said beside the result: something to check about the file (T785). */
  load: () => Promise<{ name: string; blob: Blob; note?: string | null }>;
  className?: string;
  disabled?: boolean;
  /** Leave out Download, for a screen that only prints. */
  printOnly?: boolean;
  /** The words on the Print button, where "Print" alone is not enough. */
  printLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");

  async function run(mode: "print" | "download") {
    setBusy(true);
    setDone("");
    setError("");
    try {
      const result = await runPrintable(mode, load, { hasDownload: !printOnly });
      if (result) setDone([printableDoneMessage(mode, result.outcome), result.file.note].filter(Boolean).join(" "));
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "That file could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} aria-label={`Print ${what}`}
        onClick={() => void run("print")}>
        <Printer size={18} aria-hidden="true" /> {printLabel}
      </button>
      {!printOnly && (
        <button type="button" className={className} disabled={disabled || busy} aria-label={`Download ${what}`}
          onClick={() => void run("download")}>
          <Download size={18} aria-hidden="true" /> Download
        </button>
      )}
      {done && <span className="print-download-note" role="status">{done}</span>}
      {error && <span className="print-download-note" role="alert">{error}</span>}
    </>
  );
}
