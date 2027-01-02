import { useCallback, useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import type { AgencyAccess, AgencyDecision } from "../../data/agencyReview";
import type { OperatorAgency, PendingAgency } from "../../data/types";

/** Every agency on the platform, and the review decision. */
export function useAgencies(onSaved: (message: string) => void) {
  const { api, refresh } = useData();
  const [agencies, setAgencies] = useState<OperatorAgency[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setAgencies(await api.listAgencies());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load agencies.");
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  /** Throws when the decision was not saved, for the dialog to show. */
  async function review(agency: PendingAgency, decision: AgencyDecision, reason: string) {
    await api.reviewAgency(agency.id, decision, reason);
    onSaved(decision === "active" ? `${agency.agencyCode} is active.` : `${agency.agencyCode} was rejected.`);
    // Saved: a failed reload must not read as a failed decision.
    await Promise.all([load(), refresh().catch(() => undefined)]);
  }

  /** Suspend or reactivate. Throws like review(). */
  async function setAccess(agency: PendingAgency, access: AgencyAccess, reason: string) {
    await api.setAgencyAccess(agency.id, access, reason);
    onSaved(`${agency.agencyCode} is ${access === "suspended" ? "suspended" : "active again"}.`);
    await load();
  }
  return { agencies, error, load, review, setAccess };
}
