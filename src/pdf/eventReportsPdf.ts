import type { AgencyIdentity } from "../data/agencyIdentity";
import { deriveGerResolutionDisplay, gerEventTime, type GerReport } from "../data/ger";
import { gerDetailRows, gerToldLines } from "../data/gerTypeQuestions";
import { stampRecordMark, startBrandedDoc } from "./brandHeader";

/**
 * eventReportsPdf.ts — a home's event reports (GER) for a date range (T663):
 * what happened, what was done, and where the review and follow-up stand.
 * Status is always words, so the page reads the same in black and white.
 */
const PAGE_BOTTOM = 720;
const WIDTH = 504;

const STATUS_WORD: Record<GerReport["status"], string> = {
  draft: "Draft",
  submitted: "Waiting for review",
  approved: "Approved",
  returned: "Returned for corrections",
};
const FOLLOW_UP_WORD = {
  unaddressed: "Not started",
  in_progress: "In progress",
  overdue: "Overdue",
  resolved: "Resolved",
} as const;

function day(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function eventReportsFileName(siteName: string, from: string, to: string): string {
  const slug = siteName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug}-event-reports-${from}-to-${to}.pdf`;
}

export function buildEventReportsPdf(input: {
  agencyName: string;
  siteName: string;
  from: string;
  to: string;
  reports: GerReport[];
  nameOf: (individualId: string) => string;
  generatedByName: string;
  generatedAt: string;
  logoDataUrl?: string | null;
  agencyIdentity?: AgencyIdentity;
}) {
  const { doc, margin, y: startY } = startBrandedDoc("Event Reports (GER)", {
    agencyName: input.agencyName,
    agencyIdentity: input.agencyIdentity,
    logoDataUrl: input.logoDataUrl,
  });
  let y = startY;

  const write = (text: string, options: { bold?: boolean; size?: number; indent?: number } = {}) => {
    const { bold = false, size = 10, indent = 0 } = options;
    const setFont = () => {
      doc.setFont("helvetica", bold ? "bold" : "normal");
      doc.setFontSize(size);
      doc.setTextColor(36, 30, 24);
    };
    setFont();
    // Line by line, so a long description carries on to the next page.
    for (const line of doc.splitTextToSize(text, WIDTH - indent) as string[]) {
      if (y > PAGE_BOTTOM) {
        doc.addPage();
        y = 64;
        setFont();
      }
      doc.text(line, margin + indent, y);
      y += size + 4;
    }
  };

  write(`${input.siteName} · ${day(input.from)} to ${day(input.to)}`);
  write(
    input.reports.length === 0
      ? "No event reports were submitted for this home in these dates."
      : `${input.reports.length} event report${input.reports.length === 1 ? "" : "s"}, newest first. Prepared by ${input.generatedByName}.`,
  );
  y += 10;

  for (const report of input.reports) {
    // Keep a report's heading with its first lines.
    if (y + 70 > PAGE_BOTTOM) {
      doc.addPage();
      y = 64;
    }
    write(`${report.eventType} — ${input.nameOf(report.individualId)}`, { bold: true, size: 12 });
    write(
      [
        `${day(report.eventDate)}${report.eventTime ? ` at ${gerEventTime(report.eventTime)}` : ""}`,
        report.location,
        `Severity: ${report.severity}`,
      ]
        .filter(Boolean)
        .join(" · "),
      { indent: 12 },
    );
    const followUp = FOLLOW_UP_WORD[deriveGerResolutionDisplay(report)];
    const due = report.resolutionDueOn ? `, due ${day(report.resolutionDueOn)}` : "";
    const lines: [string, string][] = [
      ["Status", STATUS_WORD[report.status]],
      ["Follow-up", `${followUp}${due}`],
      ["What happened", report.description],
      // A question keeps its own mark: "Were they hurt? Yes".
      ...gerDetailRows(report.eventType, report.typeDetails, report.status),
      ["What was done", report.immediateActions],
      ["Told", [...gerToldLines(report.eventType, report.typeDetails), ...report.notificationsMade.map((n) => `${n.party}: ${n.name}${n.atTime ? ` (${n.atTime})` : ""}`)].join("; ")],
      ["Reported by", report.reporterName],
      ["Closing note", report.closureNote],
    ];
    for (const [label, value] of lines) if (value.trim()) write(`${label}${label.endsWith("?") ? "" : ":"} ${value}`, { indent: 12 });
    y += 12;
  }

  stampRecordMark(doc, { documentId: "event-reports", generatedAt: input.generatedAt });
  return doc;
}
