/**
 * MedicationScriptLink — D61: the Therap-style per-medication script link.
 *
 * One small block, used on every surface that shows a medication (chart
 * medication board, desktop MAR, phone MAR, supply forecast, orders card,
 * Medication orders worklist): "Script on file" with View and Print, or
 * "No script on file" in words — never colour alone.
 *
 * The file is read through api.getChartFile({ type: "prescription" }),
 * which goes through the authenticated client: chart_files_select and the
 * care-plan-docs storage policy both require private.can_read_individual,
 * so only staff with the Individual on their caseload (D68 assignment
 * on/off) get the bytes. There is no public or signed URL to leak or
 * outlive an assignment. Website: View opens a new tab, Print prints in
 * its own tab. Phone app: both hand the file to the share sheet (where
 * Print lives).
 */
import { useState } from "react";
import { FileText, FileX, Printer } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { openBlob, printableWithin, runPrintable, storedFile } from "../../data/openFile";

export default function MedicationScriptLink({
  fileId,
  medicationName,
  compact = false,
}: {
  fileId: string | null | undefined;
  medicationName: string;
  /** Phone rows / dense lists: one "Script" button instead of View + Print. */
  compact?: boolean;
}) {
  const { api } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!fileId) {
    return (
      <p className="med-script-line med-script-missing">
        <FileX size={16} aria-hidden="true" />
        <span>No script on file</span>
      </p>
    );
  }

  async function open(mode: "view" | "print") {
    if (!fileId) return;
    setBusy(true);
    setError("");
    try {
      const load = () => api.getChartFile({ type: "prescription", id: fileId })
        .then((file) => storedFile(file, "The script could not be found."));
      if (mode === "print") {
        await runPrintable("print", load, { hasDownload: false });
        return;
      }
      const file = await printableWithin(load);
      openBlob(file.name, file.blob);
    } catch (err) {
      setError((err as Error).message || "Could not open the script.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="med-script-line">
      <span className="med-script-label">
        <FileText size={16} aria-hidden="true" />
        <span>Script on file</span>
      </span>
      <span className="med-script-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void open("view")}
          aria-label={`View the script for ${medicationName}`}
        >
          <FileText size={16} aria-hidden="true" /> {compact ? "Script" : "View script"}
        </button>
        {!compact && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void open("print")}
            aria-label={`Print the script for ${medicationName}`}
          >
            <Printer size={16} aria-hidden="true" /> Print
          </button>
        )}
      </span>
      {error && (
        <span className="form-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
