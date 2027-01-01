import { useMemo, useRef } from "react";

/**
 * For a screen whose reads can overlap: only the latest started read may show
 * its answer. A failed newer read also invalidates older in-flight answers,
 * leaving the screen as it was. `drop()` invalidates reads when the screen
 * turns to another record.
 */
export function useNewestRead() {
  const started = useRef(0);
  return useMemo(() => ({
    start() {
      const mine = ++started.current;
      return () => mine === started.current;
    },
    drop() {
      ++started.current;
    },
  }), []);
}
