/**
 * Size limit for PDFs filed on an Individual's chart (the agency-documents
 * bucket). It matches the PCSP AI upload limit, so a PCSP added at intake is
 * both filed on the chart and read for extraction.
 */
export const CHART_DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
export const CHART_DOCUMENT_MAX_LABEL = "15 MB";
export const CHART_DOCUMENT_TOO_LARGE = `Choose a PDF smaller than ${CHART_DOCUMENT_MAX_LABEL}.`;
