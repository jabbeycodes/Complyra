import { useEffect, useRef, type FocusEvent } from "react";
import { confirmDialog, type ConfirmDialogOptions } from "../../components/ConfirmDialog";
import { pageGuards, withoutAsking, type PageGuard } from "../../navigation/leaveGuard";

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
 * A form's question before something typed is thrown away. `question` is null
 * while there is nothing to lose. The menu, search, sign-out and the browser's
 * Back ask it too, and closing or reloading gives the browser's own prompt.
 * `leaveRef` lends the same check to the page around the form, for its own
 * ways out. `onPage` is false for a form in a dialog, which stays open over a
 * page change. A form that closes once saved closes through `closeSaved`, so a move
 * that was waiting for the save still goes.
 */
export function useLeaveCheck({
  question,
  busy,
  leaveRef,
  onPage = true,
}: {
  question: ConfirmDialogOptions | null;
  busy: boolean;
  leaveRef?: { current: LeaveCheck | null };
  onPage?: boolean;
}) {
  const lastField = useRef<HTMLElement | null>(null);
  const afterSave = useRef<(() => void) | null>(null);
  const mounted = useRef(false);
  const asking = useRef(false);

  const ask = async (asked: ConfirmDialogOptions, go: () => void) => {
    // A second press while the question is up is the same question.
    if (asking.current) return;
    asking.current = true;
    const ok = await confirmDialog({ ...asked, cancelLabel: "Keep editing" });
    asking.current = false;
    if (!mounted.current) return;
    if (ok) withoutAsking(go);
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

  const guard = useRef<PageGuard>({ holds: false, leave });
  useEffect(() => {
    if (leaveRef) leaveRef.current = leave;
    guard.current = { holds: busy || question !== null, leave };
  });
  useEffect(() => {
    if (!onPage) return;
    pageGuards.add(guard);
    return () => {
      pageGuards.delete(guard);
    };
  }, [onPage]);
  // Only while something would be lost, as browsers advise.
  const unsaved = question !== null;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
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

  const closeSaved = (close: () => void) => {
    const go = afterSave.current;
    afterSave.current = null;
    close();
    // The form still holds what it just saved until it is gone.
    if (go) withoutAsking(go);
  };

  return { leave, leaveWith, closeSaved, onFocus };
}
