import { useEffect, useState } from "react";

const entry = (): Record<string, unknown> => {
  const state: unknown = typeof window === "undefined" ? null : window.history.state;
  return state && typeof state === "object" ? (state as Record<string, unknown>) : {};
};

/**
 * State kept on the browser's history entry, beside the phone shell's screen
 * and the scroll place: a reload, Back and Forward find it again, and opening
 * the page anew starts fresh. Only ids and dates belong here, never a name.
 */
export function useEntryState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (key in entry() ? (entry()[key] as T) : initial));
  useEffect(() => {
    // Also runs on arrival: a reloaded shell writes its entry anew before this.
    const { [key]: kept, ...rest } = entry();
    const wanted = JSON.stringify(value) === JSON.stringify(initial) ? undefined : value;
    if (JSON.stringify(kept) === JSON.stringify(wanted)) return;
    window.history.replaceState(wanted === undefined ? rest : { ...rest, [key]: wanted }, "");
    // `initial` is a constant of the caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, value]);
  return [value, setValue] as const;
}
