/**
 * HouseRoster — the viewer's houses as cards they can ENTER (founder
 * redesign, 2026-12-07: "From overview users should see their houses and
 * be able to enter their houses' details page"). Each card names the
 * house, its manager and its Individuals, each Individual with an insight
 * chip (overdue / due soon / on track), and opens the house's detail page.
 *
 * Insight chips read the same pool as the house score (requirements +
 * scored consents) plus the chart's renewals, open visits and delegations
 * (workItems.ts). While consents are loading every chip says "Checking".
 */
import { ArrowRight, Building2, UserRound } from "lucide-react";
import { Avatar } from "../../components";
import type { Requirement } from "../../domain";
import type { PlanStackView } from "../../data/planStack";
import { todayIso } from "../../data/chart";
import InsightChip from "./InsightChip";
import { individualWorkItems, itemsBySubject, personInsight, type PersonInsight } from "./workItems";
import type { ChartPerson } from "../../navigation/routes";
import "./dashboards.css";

export interface RosterSite {
  id: string;
  name: string;
  program?: string;
  manager?: string;
}

export interface RosterPerson {
  id: string;
  name: string;
  site: string;
  siteId?: string | null;
  color?: string;
  photoUrl?: string | null;
}

/** Per-person insight for everyone in scope, or null while loading. */
export function rosterInsights(input: {
  people: RosterPerson[];
  sites: RosterSite[];
  requirements: Requirement[];
  planStacks: PlanStackView[];
  loading: boolean;
  today?: string;
}): Map<string, PersonInsight> | null {
  if (input.loading) return null;
  const by = itemsBySubject(
    individualWorkItems({
      people: input.people,
      sites: input.sites,
      requirements: input.requirements,
      planStacks: input.planStacks,
      today: input.today ?? todayIso(),
    }),
  );
  return new Map(input.people.map((p) => [p.id, personInsight(by.get(p.id) ?? [])] as const));
}

const MAX_FACES = 8;

export default function HouseRoster({
  title = "Your houses",
  description,
  sites,
  people,
  insights,
  onOpenHouse,
  onOpenPerson,
}: {
  title?: string;
  description?: string;
  sites: RosterSite[];
  people: RosterPerson[];
  insights: Map<string, PersonInsight> | null;
  onOpenHouse: (siteId: string) => void;
  onOpenPerson: (person: ChartPerson) => void;
}) {
  if (!sites.length) return null;
  return (
    <section className="panel house-roster" aria-label={title}>
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p>
            {description ??
              "Open a house to see its full page. Each Individual shows whether anything is overdue or due soon."}
          </p>
        </div>
      </div>
      <ul className="house-roster-grid">
        {sites.map((site) => {
          const residents = people.filter((p) => (p.siteId ? p.siteId === site.id : p.site === site.name));
          const tally = { overdue: 0, dueSoon: 0, onTrack: 0 };
          if (insights) for (const p of residents) {
            const i = insights.get(p.id);
            if (i) tally[i.tone] += 1;
          }
          const shown = residents.slice(0, MAX_FACES);
          return (
            <li key={site.id} className="house-roster-card">
              <button
                type="button"
                className="house-roster-open"
                onClick={() => onOpenHouse(site.id)}
                aria-label={`Open ${site.name}`}
              >
                <span className="house-roster-icon" aria-hidden="true">
                  <Building2 size={18} />
                </span>
                <span className="house-roster-name">
                  <strong>{site.name}</strong>
                  <small>
                    {[site.program, site.manager ? `Manager: ${site.manager}` : null].filter(Boolean).join(" · ") ||
                      " "}
                  </small>
                </span>
                <span className="house-roster-go">
                  Open house <ArrowRight size={15} aria-hidden="true" />
                </span>
              </button>
              <p className="house-roster-summary">
                <UserRound size={14} aria-hidden="true" /> {residents.length} Individual
                {residents.length === 1 ? "" : "s"}
                {residents.length > 0 &&
                  (insights
                    ? ` · ${tally.overdue} overdue · ${tally.dueSoon} due soon · ${tally.onTrack} on track`
                    : " · checking items…")}
              </p>
              {residents.length > 0 && (
                <ul className="house-roster-people" aria-label={`Individuals at ${site.name}`}>
                  {shown.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="house-roster-person" onClick={() => onOpenPerson({ individualId: p.id })}>
                        <Avatar name={p.name} color={p.color} src={p.photoUrl ?? undefined} small />
                        <span className="house-roster-person-name">{p.name}</span>
                        <InsightChip insight={insights?.get(p.id) ?? null} />
                      </button>
                    </li>
                  ))}
                  {residents.length > shown.length && (
                    <li>
                      <button type="button" className="house-roster-more" onClick={() => onOpenHouse(site.id)}>
                        +{residents.length - shown.length} more at {site.name}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
