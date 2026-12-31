import { useEffect, useRef, type FocusEvent } from "react";
import { confirmDialog, type ConfirmDialogOptions } from "../../components/ConfirmDialog";

/**
 * Runs `go` at once when nothing typed would be lost (true). Otherwise it
 * asks first, or waits for a save in progress (false).
 */
export type LeaveCheck = (go: () => void) => boolean;

/** Same values, counting a field typed in and emptied again as untouched. */
export function sameValues(a: Record<string, string>, b: Record<string, string>): boolean {
  return [...Object.keys(a), ...Object.keys(b)].every((key) => (a[key] ?? "") === (b[key] ?? ""));
}

/**
 * The tracker forms' question before something typed is thrown away.
 * `question` is null while there is nothing to lose. `leaveRef` lends the
 * same check to the chart around the forms, for its own ways out.
 */
export function useLeaveCheck({
  question,
  busy,
  leaveRef,
}: {
  question: ConfirmDialogOptions | null;
  busy: boolean;
  leaveRef?: { current: LeaveCheck | null };
}) {
  const lastField = useRef<HTMLElement | null>(null);
  const afterSave = useRef<(() => void) | null>(null);
  const mounted = useRef(false);

  const ask = async (asked: ConfirmDialogOptions, go: () => void) => {
    const ok = await confirmDialog({ ...asked, cancelLabel: "Keep editing" });
    if (!mounted.current) return;
    if (ok) go();
    // The question hands focus back to what was pressed; typing goes on here.
    else if (lastField.current?.isConnected) lastField.current.focus();
  };

  const leaveWith = (asked: ConfirmDialogOptions | null, go: () => void): boolean => {
    if (busy) {
      // Being saved is not unsaved: the answer decides whether to ask.
      afterSave.current = go;
      return false;
    }
    if (asked) {
      void ask(asked, go);
      return false;
    }
    go();
    return true;
  };
  const leave: LeaveCheck = (go) => leaveWith(question, go);

  useEffect(() => {
    if (busy || !afterSave.current) return;
    const go = afterSave.current;
    afterSave.current = null;
    leave(go);
  }, [busy]);

  useEffect(() => {
    if (leaveRef) leaveRef.current = leave;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (leaveRef) leaveRef.current = null;
    };
  }, [leaveRef]);

  const onFocus = (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches("form input, form select, form textarea")) lastField.current = event.target;
  };

  return { leave, leaveWith, onFocus };
}
