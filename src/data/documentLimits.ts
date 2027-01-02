/**
 * Size limit for PDFs filed on an Individual's chart (the agency-documents
 * bucket). It matches the PCSP AI upload limit, so a PCSP added at intake is
 * both filed on the chart and read for extraction.
 */
export const CHART_DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
export const CHART_DOCUMENT_MAX_LABEL = "15 MB";
export const CHART_DOCUMENT_TOO_LARGE = `Choose a PDF smaller than ${CHART_DOCUMENT_MAX_LABEL}.`;

export function assertChartPdf(file: File) {
  if (!file.name.toLowerCase().endsWith(".pdf")) throw new Error("Choose a PDF file.");
  if (file.size === 0) throw new Error("Choose a PDF that is not empty.");
  if (file.size > CHART_DOCUMENT_MAX_BYTES) throw new Error(CHART_DOCUMENT_TOO_LARGE);
}
