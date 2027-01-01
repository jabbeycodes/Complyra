import type { ConfirmDialogOptions } from "../../components/ConfirmDialog";
import type { GerReportDraft } from "../../data/ger";

/**
 * An event report as flat values for sameValues(): a box typed in and emptied
 * again is as it was. Its two dates count only on a report already saved
 * (`onFile`), as on the health trackers.
 */
export function reportValues(draft: GerReportDraft, onFile: boolean): Record<string, string> {
  return {
    ...(onFile ? { eventDate: draft.eventDate, reporterDate: draft.reporterDate ?? "" } : {}),
    individualId: draft.individualId,
    linked: [...(draft.linkedIndividualIds ?? [])].sort().join(),
    eventTime: draft.eventTime ?? "",
    location: (draft.location ?? "").trim(),
    eventType: draft.eventType,
    severity: draft.severity,
    description: draft.description.trim(),
    immediateActions: (draft.immediateActions ?? "").trim(),
    told: (draft.notificationsMade ?? []).map((n) => `${n.party}|${n.name}|${n.atTime}`).join("\n"),
    witnesses: (draft.witnesses ?? "").trim(),
    reporterName: (draft.reporterName ?? "").trim(),
    reporterSignature: (draft.reporterSignature ?? "").trim(),
    ...Object.fromEntries(
      Object.entries(draft.typeDetails ?? {}).map(([key, value]) => [`detail:${key}`, String(value ?? "").trim()]),
    ),
  };
}

/** The question before an unsaved report goes, in the words of the screen it is on. */
export function reportQuestion(onFile: boolean, called: "event report" | "incident report"): ConfirmDialogOptions {
  return onFile
    ? {
        title: "Discard your changes?",
        body: "The saved report stays as it was. What you changed since will not be kept.",
        confirmLabel: "Discard changes",
      }
    : {
        title: `Discard this ${called}?`,
        body: "It is not saved. What you entered here will not be kept.",
        confirmLabel: "Discard report",
      };
}

/** The same, for what a manager typed under a filed report. */
export function followUpQuestion(reviewNote: boolean, followUp: boolean): ConfirmDialogOptions | null {
  if (!reviewNote && !followUp) return null;
  const what = reviewNote && followUp ? "review note and follow-up changes" : followUp ? "follow-up changes" : "review note";
  return {
    title: `Discard your ${what}?`,
    body: "The event report stays as it was. What you typed here will not be kept.",
    confirmLabel: followUp ? "Discard changes" : "Discard note",
  };
}
