import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../../components/ConfirmDialog";
import { useData } from "../../data/DataProvider";
import type { PendingAgency } from "../../data/types";

/** Every agency on the platform, and the two review actions. */
export function useAgencies(onSaved: (message: string) => void) {
  const { api, refresh } = useData();
  const [agencies, setAgencies] = useState<PendingAgency[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAgencies(await api.listAgencies());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load agencies.");
    }
  }, [api]);
  useEffect(() => void load(), [load]);

  async function review(agency: PendingAgency, status: "active" | "rejected") {
    if (
      status === "rejected" &&
      !(await confirmDialog({
        title: `Reject ${agency.name}?`,
        body: `A rejection is final. ${agency.agencyCode} becomes free for a new application.`,
        confirmLabel: "Reject agency",
      }))
    )
      return;
    setBusyId(agency.id);
    setError("");
    try {
      await api.setAgencyStatus(agency.id, status);
      await load();
      await refresh();
      onSaved(status === "active" ? `${agency.agencyCode} is active.` : `${agency.agencyCode} was rejected.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update that agency.");
    } finally {
      setBusyId(null);
    }
  }
  return { agencies, error, busyId, load, review };
}
