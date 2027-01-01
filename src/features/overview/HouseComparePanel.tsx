/**
 * Issue #98 — every house side by side: drills, safety, training,
 * certificates, supply and shift notes, with the houses that need attention
 * first. Read only when opened, because it reads every house.
 */
import { useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import type { ChartPerson } from "../../navigation/routes";
import HouseDetailPanel, { HouseCheckTiles } from "../siteDetail/HouseDetailPanel";
import type { HouseCheck, HouseCheckKind } from "../siteDetail/houseChecks";
import { useHouseChecks } from "../siteDetail/useHouseChecks";

/** QA disputes need several reads per house, and have their own page. */
const SKIP: HouseCheckKind[] = ["disputes"];

/** Most checks overdue first, then most needing attention; otherwise the order given. */
export function housesByNeed<T extends { id: string }>(sites: T[], checks: ReadonlyMap<string, HouseCheck[]>): T[] {
  const count = (site: T, statuses: string[]) =>
    (checks.get(site.id) ?? []).filter((check) => statuses.includes(check.status)).length;
  return [...sites].sort((a, b) =>
    count(b, ["Overdue"]) - count(a, ["Overdue"]) ||
    count(b, ["Needs attention", "Due soon"]) - count(a, ["Needs attention", "Due soon"]));
}

export default function HouseComparePanel({
  sites,
  onOpenHouse,
  onOpenPerson,
}: {
  sites: { id: string; name: string }[];
  onOpenHouse: (siteId: string) => void;
  onOpenPerson: (person: ChartPerson) => void;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ siteId: string; kind: HouseCheckKind } | null>(null);
  const { checks, again } = useHouseChecks(sites.map((site) => site.id), { enabled: open, skip: SKIP });
  if (sites.length < 2 || !checks.get(sites[0].id)?.length) return null;
  const loading = [...checks.values()].some((list) => list.some((check) => check.status === "Loading"));
  const detail = shown && checks.get(shown.siteId)?.find((check) => check.kind === shown.kind);
  return (
    <section className="panel house-compare" aria-label="Compare houses">
      <Collapsible open={open} onOpenChange={(next) => setOpen(next)}>
        <CollapsibleTrigger className="button" aria-expanded={open}>
          <ChevronRight size={16} aria-hidden="true" /> Compare houses this month
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="muted" role="status">
            {loading ? "Loading each house…" : "Houses that need attention are first. Open any check to see what is missing."}
          </p>
          <ul className="house-compare-list">
            {/* Kept in the given order until every house is in, so nothing moves under a finger. */}
            {(loading ? sites : housesByNeed(sites, checks)).map((site) => (
              <li key={site.id}>
                <div className="house-compare-head">
                  <h3>{site.name}</h3>
                  <button type="button" className="text-button" onClick={() => onOpenHouse(site.id)}>
                    Open {site.name} <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </div>
                <HouseCheckTiles
                  checks={checks.get(site.id) ?? []}
                  houseName={site.name}
                  onOpen={(check) => setShown({ siteId: site.id, kind: check.kind })}
                />
              </li>
            ))}
          </ul>
        </CollapsiblePanel>
      </Collapsible>
      {shown && detail && (
        <HouseDetailPanel
          detail={detail}
          houseName={sites.find((site) => site.id === shown.siteId)?.name ?? ""}
          failed={detail.status === "Unavailable"}
          onAgain={again}
          onClose={() => setShown(null)}
          onOpenIndividual={onOpenPerson}
        />
      )}
    </section>
  );
}
