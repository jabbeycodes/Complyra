import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { openPrintable, printableDoneMessage, printableWithin } from "../data/openFile";
import "./printDownload.css";

/**
 * Print and Download for one printable, with a line that says what
 * happened. The file is made (or fetched) only when a button is pressed.
 */
export default function PrintDownloadButtons({ what, load, className = "button", disabled = false }: {
  /** Names the printable for screen readers: "Print {what}". */
  what: string;
  load: () => Promise<{ name: string; blob: Blob }>;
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
    try {
      const file = await printableWithin(load);
      setDone(printableDoneMessage(mode, await openPrintable(file.name, file.blob, mode)));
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
