import type { ConfirmDialogOptions } from "../../components/ConfirmDialog";

/** What someone has entered on a shift note, on the chart or the phone. */
interface NoteEntry {
  noteDate: string;
  shift: string;
  beginTime: string;
  endTime: string;
  location: string;
  waiverService: string;
  summary: string;
  scores: { taskId: string; levelId: string; comment: string }[];
}

/**
 * The entry as flat values for sameValues(): a box typed in and emptied again
 * is as it was. The date counts only on a note already saved (`onFile`), as on
 * the health trackers. The signature is filled in by the form, so it never counts.
 */
export function noteValues(entry: NoteEntry, onFile: boolean): Record<string, string> {
  return {
    ...(onFile ? { noteDate: entry.noteDate } : {}),
    shift: entry.shift,
    beginTime: entry.beginTime,
    endTime: entry.endTime,
    location: entry.location.trim(),
    waiverService: entry.waiverService,
    summary: entry.summary.trim(),
    ...Object.fromEntries(
      entry.scores.flatMap((score) => [
        [`level:${score.taskId}`, score.levelId],
        [`comment:${score.taskId}`, score.comment.trim()],
      ]),
    ),
  };
}

/** The question before an unsaved note goes, in the words of the screen it is on. */
export function noteQuestion(onFile: boolean, called: "shift note" | "entry"): ConfirmDialogOptions {
  if (onFile) {
    return {
      title: "Discard your changes?",
      body: `The saved ${called === "entry" ? "entry" : "note"} stays as it was. What you changed here will not be kept.`,
      confirmLabel: "Discard changes",
    };
  }
  return {
    title: `Discard this ${called}?`,
    body: "It is not saved. What you wrote here will not be kept.",
    confirmLabel: called === "entry" ? "Discard entry" : "Discard note",
  };
}
