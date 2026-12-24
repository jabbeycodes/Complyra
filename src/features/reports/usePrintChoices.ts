import { useMemo, useState } from "react";
import type { WorkspaceView } from "../../data/localApi";
import {
  choosePrint, clearPrintFields, hasPrintFields, readPrintChoices, visiblePrintChoices, writePrintChoices,
  type PrintChoicesState, type PrintFields,
} from "../../data/printChoices";

const NO_SCOPE = { sites: [], individuals: [] };

/** T732: the kept print choices, for the full-page and the phone library alike. */
export function usePrintChoices(
  owner: { agencyId: string; userId: string } | null | undefined,
  workspace: WorkspaceView | null | undefined,
) {
  const [kept, setKept] = useState(() => readPrintChoices(owner));
  const scope = workspace ?? NO_SCOPE;
  const state = useMemo(() => visiblePrintChoices(kept, scope), [kept, scope]);

  function update(change: (current: PrintChoicesState) => PrintChoicesState) {
    const next = change(visiblePrintChoices(readPrintChoices(owner), scope));
    writePrintChoices(owner, next);
    setKept(next);
  }
  return {
    state,
    chosen: hasPrintFields(state),
    choose: (patch: Partial<PrintFields>, reportId?: string) =>
      update((current) => choosePrint(current, patch, scope.individuals, reportId)),
    show: (view: Partial<Pick<PrintChoicesState, "group" | "openReport">>) => update((current) => ({ ...current, ...view })),
    clear: () => update(clearPrintFields),
  };
}
