/**
 * T691 — making one report from the library, for the desktop cards and the
 * phone form alike: preview, print or download, with an end to the wait and
 * a line that says what happened and how many pages it is.
 */
import { useState, type ReactNode } from "react";
import { openBlob, pdfPageCount, printableDoneMessage, printableWithin, runPrintable } from "../../data/openFile";
import { isNativeApp } from "../../mobile/native";
import DocumentPreviewDialog, { watermarkText } from "../candidates/DocumentPreviewDialog";
import type { ReportDefinition } from "./reportLibrary";
import { REPORT_RUNNERS, type ReportFile, type ReportRunContext, type ReportScopeSelection } from "./reportRunners";

export type ReportRunMode = "preview" | "print" | "download";

const pagesText = (pages: number | null) => (pages ? ` ${pages} ${pages === 1 ? "page" : "pages"}.` : "");

export function useReportRun(def: ReportDefinition, ctx: ReportRunContext) {
  const [busy, setBusy] = useState<ReportRunMode | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [shown, setShown] = useState<ReportFile | null>(null);

  async function run(mode: ReportRunMode, scope: ReportScopeSelection) {
    setBusy(mode);
    setError("");
    setDone("");
    try {
      const make = async () => {
        const made = await REPORT_RUNNERS[def.id](ctx, scope);
        return { ...made, pages: await pdfPageCount(made.blob) };
      };
      if (mode !== "preview") {
        const result = await runPrintable(mode, make);
        if (result) setDone(`${printableDoneMessage(mode, result.outcome)}${pagesText(result.file.pages)}`);
        return;
      }
      const { pages, ...file } = await printableWithin(make);
      if (isNativeApp()) {
        // A phone app's web view cannot show a PDF, so the system viewer opens it.
        openBlob(file.name, file.blob);
      } else {
        setShown(file);
        setDone(`Ready to look at.${pagesText(pages)}`);
      }
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : "That report could not be built.");
    } finally {
      setBusy(null);
    }
  }

  const preview: ReactNode = shown && (
    <DocumentPreviewDialog
      title={def.title}
      watermark={watermarkText({ candidateName: "Preview", viewerName: ctx.session.fullName, at: new Date() })}
      fullScreen
      onClose={() => setShown(null)}
      load={async () => ({
        bytes: new Uint8Array(await shown.blob.arrayBuffer()), contentType: shown.blob.type || "application/pdf", fileName: shown.name,
      })}
    />
  );
  return { run, busy, error, done, preview };
}
