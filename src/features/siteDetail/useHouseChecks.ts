/**
 * Issue #98 — the reads behind the house status tiles, for one house or
 * several. Houses are read one after another, so an agency with many homes
 * does not send every request at once; each house fills in as it arrives.
 */
import { useEffect, useMemo, useState } from "react";
import { useData } from "../../data/DataProvider";
import { todayIso } from "../../data/chart";
import { staffAtHouse } from "../../data/individualTransfer";
import { useDosesSavedElsewhere, useSavesElsewhere } from "../../data/savedElsewhere";
import {
  CERTIFICATE_DAYS, houseChecks, visibleHouseChecks, type HouseCheck, type HouseCheckKind, type HouseReads,
} from "./houseChecks";

/** Disputes are raised on recent reviews; older ones are settled. */
const REVIEWS_READ = 4;

export function useHouseChecks(
  siteIds: string[],
  { enabled = true, skip = [] }: { enabled?: boolean; skip?: HouseCheckKind[] } = {},
): { checks: Map<string, HouseCheck[]>; again: () => void } {
  const { api, session, workspace } = useData();
  const doses = useDosesSavedElsewhere();
  const certificateSaves = useSavesElsewhere("certificates");
  const [tries, setTries] = useState(0);
  const [reads, setReads] = useState<ReadonlyMap<string, HouseReads>>(new Map());
  const siteKey = siteIds.join(",");
  const skipKey = skip.join(",");
  const kinds = useMemo(
    () => (session ? visibleHouseChecks(session).filter((kind) => !skipKey.split(",").includes(kind)) : []),
    [session, skipKey],
  );

  useEffect(() => {
    if (!enabled || !workspace || !siteKey) return;
    let current = true;
    const keep = async <K extends keyof HouseReads>(siteId: string, kind: K, read: () => Promise<HouseReads[K]>) => {
      if (!kinds.includes(kind)) return;
      const value = await read().catch(() => "failed" as const);
      if (!current) return;
      setReads((before) => new Map(before).set(siteId, { ...before.get(siteId), [kind]: value }));
    };
    // One read covers every house.
    const certificates = kinds.includes("certificates") ? api.certificatesExpiringSoon(CERTIFICATE_DAYS) : Promise.resolve([]);
    certificates.catch(() => undefined);
    void (async () => {
      for (const siteId of siteKey.split(",")) {
        if (!current) return;
        const here = new Set(staffAtHouse(workspace.staff, siteId, workspace.houseStaffIds).map((row) => row.id));
        await Promise.all([
          keep(siteId, "training", () => api.listStaffNeedingClearance(siteId)),
          keep(siteId, "certificates", async () => (await certificates).filter((row) => here.has(row.userId))),
          keep(siteId, "supply", () => api.getMedicationSupplyStatus(siteId)),
          keep(siteId, "notes", () => api.getSiteShiftNotes(siteId)),
          keep(siteId, "disputes", async () => {
            const reviews = (await api.getQaSiteHistory(siteId, true))
              .sort((a, b) => b.year - a.year || b.quarter - a.quarter)
              .slice(0, REVIEWS_READ);
            const items = await Promise.all(reviews.map((review) => api.getQaAuditItems(review.id)));
            return reviews.flatMap((review, index) =>
              items[index].filter((item) => item.status === "disputed").map((item) => ({ audit: `Q${review.quarter} ${review.year}`, item })));
          }),
        ]);
      }
    })();
    return () => { current = false; };
  }, [api, workspace, siteKey, kinds, enabled, doses, certificateSaves, tries]);

  const checks = useMemo(() => {
    const made = new Map<string, HouseCheck[]>();
    if (!workspace || !siteKey) return made;
    for (const siteId of siteKey.split(",")) {
      made.set(siteId, houseChecks({
        kinds,
        siteId,
        today: todayIso(),
        monthly: workspace.monthly,
        deadlines: workspace.monthlyDue,
        individuals: workspace.individuals.filter((row) => row.siteId === siteId),
        staff: workspace.staff,
        reads: reads.get(siteId) ?? {},
      }));
    }
    return made;
  }, [workspace, siteKey, kinds, reads]);

  return {
    checks,
    again: () => {
      // Back to "Loading", so the button visibly does something.
      setReads(new Map());
      setTries((count) => count + 1);
    },
  };
}
