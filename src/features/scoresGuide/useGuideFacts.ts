/**
 * The guide's figures from the agency's effective rules — the same rules
 * store and the same derivations (operatingRulesFrom, trainingHourRulesFrom)
 * the points ledger and the training gate read, so the guide never quotes a
 * number the engines are not using. Falls back to the platform defaults
 * (exactly what the engines fall back to) until the store answers.
 */
import { useEffect, useMemo, useState } from "react";
import { createRulesStore } from "../../data/rulesStore";
import { operatingRulesFrom } from "../../data/rules";
import type { SessionUser } from "../../data/types";
import { trainingHourRulesFrom } from "../training/gate";
import { guideFactsFrom, type GuideFacts } from "./scoresGuide";

export function useGuideFacts(
  session: Pick<SessionUser, "userId" | "fullName" | "agencyId" | "roleKey" | "platformAdmin" | "mustChangePassword"> | null,
): GuideFacts {
  const store = useMemo(() => {
    if (!session) return null;
    return createRulesStore({
      userId: session.userId,
      fullName: session.fullName,
      isOperator: Boolean(session.platformAdmin),
      adminOfAgencyId: session.roleKey === "administrator" ? session.agencyId : null,
      memberOfAgencyIds: [session.agencyId],
    });
  }, [session?.userId, session?.fullName, session?.agencyId, session?.roleKey, session?.platformAdmin]);
  const [facts, setFacts] = useState<GuideFacts>(() => guideFactsFrom());

  useEffect(() => {
    // Same first-sign-in gate as useOperatingRules: effective_rules refuses
    // until the first password change, so keep the defaults.
    if (!session || !store || session.mustChangePassword) return;
    let cancelled = false;
    store
      .effectiveRules(session.agencyId)
      .then((rows) => {
        if (!cancelled) setFacts(guideFactsFrom(operatingRulesFrom(rows), trainingHourRulesFrom(rows), true));
      })
      .catch(() => {
        if (!cancelled) setFacts(guideFactsFrom());
      });
    return () => {
      cancelled = true;
    };
  }, [store, session?.agencyId]);

  return facts;
}
