import { useMemo, useRef } from "react";

/**
 * For a screen whose reads can overlap: an older answer never replaces a newer
 * one. `start()` before a read returns the check to make before showing its
 * answer. `drop()` when the screen turns to another record, so nothing still
 * on its way for the last one is shown.
 */
export function useNewestRead() {
  const started = useRef(0);
  const shown = useRef(0);
  return useMemo(() => ({
    start() {
      const mine = ++started.current;
      return () => {
        if (mine < shown.current) return false;
        shown.current = mine;
        return true;
      };
    },
    drop() {
      shown.current = ++started.current;
    },
  }), []);
}
