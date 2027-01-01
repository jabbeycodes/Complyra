/**
 * useConsentRegister.ts — the consent register as a scoring input.
 *
 * The compliance-score surfaces (Overview donuts, program-site cards,
 * the program-site page, the mobile home band, the Individuals cards)
 * all need the same register the Consents register page loads, in the
 * same honest states:
 * - "excluded": the viewer's role cannot see consents at all — consent
 *   currency is out of that viewer's composition entirely.
 * - "loading" / "error": the register is not in hand — the consent
 *   component of any composite score is UNKNOWN, and surfaces must
 *   withhold the composite rather than present a requirements-only
 *   figure as final (the honest-load rule).
 * - "ready": the register is loaded; a loaded register whose
 *   Individuals have no records is a real answer (every required type
 *   reads Missing), never an unknown.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../../data/DataProvider";
import { canSeeConsents, type ConsentRegister } from "../../data/consents";
import { settleWithin } from "../../data/settleWithin";

/**
 * T580: a register that has not arrived by now is reported as failed, so
 * the score surfaces say "could not load" instead of loading forever.
 * Generous on purpose — the register is one read, and a slow but working
 * connection should still get its answer.
 */
export const CONSENT_REGISTER_LIMIT_MS = 30_000;
import {
  consentRequirementItems,
  type ConsentScoreInput,
} from "../overview/consentCompliance";

export type ConsentRegisterState =
  | { kind: "excluded" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; register: ConsentRegister };

export function useConsentRegister(): ConsentRegisterState {
  const { api, session, workspace } = useData();
  const role = session?.roleKey ?? "";
  const userId = session?.userId;
  const [state, setState] = useState<ConsentRegisterState>({ kind: "loading" });
  // Reads can overlap; only the newest one may write.
  const latest = useRef(0);

  const read = useCallback(() => {
    const mine = ++latest.current;
    settleWithin(
      api.getConsents(),
      CONSENT_REGISTER_LIMIT_MS,
      "Consent records took too long to load. Check your connection, then open this page again.",
    )
      .then((register) => {
        if (mine === latest.current) setState({ kind: "ready", register });
      })
      .catch((e: unknown) => {
        if (mine === latest.current)
          setState({
            kind: "error",
            message:
              e instanceof Error ? e.message : "Could not load consents.",
          });
      });
  }, [api]);

  // A different viewer starts from "loading".
  useEffect(() => {
    if (!session || !canSeeConsents(role)) {
      setState({ kind: "excluded" });
      return;
    }
    setState({ kind: "loading" });
    read();
    return () => {
      latest.current++;
    };
  }, [read, session, role, userId]);

  // X10: a workspace reload re-reads in place, so a consent changed since is
  // current everywhere. The reload keeps the same session object (T527), so
  // the effect above does not see it; what is on screen stays until the new
  // answer lands. The first workspace to arrive is not a reload: the read
  // above already covers it.
  const seenWorkspace = useRef(workspace);
  useEffect(() => {
    const previous = seenWorkspace.current;
    seenWorkspace.current = workspace;
    if (!previous || !workspace || previous === workspace) return;
    if (session && canSeeConsents(role)) read();
  }, [workspace, read, session, role]);

  if (!session || !canSeeConsents(role)) return { kind: "excluded" };
  return state;
}

/**
 * The register adapted to the score composition's input shape: scored
 * consent items when ready, "unknown" while loading or failed, and
 * "excluded" for roles that cannot see consents.
 */
export function useConsentScoreInput(
  sites: { id: string; name: string }[],
): ConsentScoreInput {
  const state = useConsentRegister();
  const siteNameForId = useMemo(
    () => new Map(sites.map((s) => [s.id, s.name] as const)),
    [sites],
  );
  return useMemo<ConsentScoreInput>(() => {
    if (state.kind === "excluded") return { kind: "excluded" };
    if (state.kind !== "ready")
      return { kind: "unknown", reason: state.kind === "error" ? "error" : "loading" };
    return {
      kind: "ready",
      items: consentRequirementItems(state.register, siteNameForId),
    };
  }, [state, siteNameForId]);
}
