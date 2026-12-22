/**
 * UnpublishedWeekAlert — T561: a plain Overview alert when the current week
 * has no published schedule at a home in view, with the path to publish it.
 *
 * Shown only to people who can publish schedules (hub.manage_schedule).
 * Each result is tagged with the scope it was read for, so a change of the
 * site filter never shows another scope's homes (the T559 rule). A failed
 * read shows nothing — the alert never claims what it could not check.
 */
import { useEffect, useState } from "react";
import { CalendarX2 } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { hasPermission } from "../../data/permissions";
import { createHrStore } from "../../data/hrStore";
import {
  coverageQueryWindow,
  currentWeekStart,
  dayHeading,
  addIsoDays,
} from "../coverage/coverageWeek";
import {
  unpublishedWeekHouses,
  unpublishedWeekLine,
  type UnpublishedWeekHouse,
} from "./unpublishedWeek";

interface Props {
  /** Homes in the Overview's current scope (id + name). */
  sites: Array<{ id: string; name: string }>;
  /** Opens the Employee Hub on Team Schedule, where shifts are published. */
  onOpenTeamSchedule: () => void;
}

export default function UnpublishedWeekAlert({ sites, onOpenTeamSchedule }: Props) {
  const { session } = useData();
  const canPublish = Boolean(session && hasPermission(session, "hub.manage_schedule"));
  const weekStart = currentWeekStart();
  const scopeKey = `${weekStart}|${sites.map((site) => site.id).join(",")}`;
  const [result, setResult] = useState<{ key: string; houses: UnpublishedWeekHouse[] } | null>(null);

  useEffect(() => {
    if (!session || !canPublish || sites.length === 0) return;
    let cancelled = false;
    const key = scopeKey;
    const store = createHrStore({
      agencyId: session.agencyId,
      userId: session.userId,
      roleKey: session.roleKey,
    });
    const range = coverageQueryWindow(weekStart);
    Promise.all(sites.map((site) => store.listShifts(range.fromIso, range.toIso, site.id)))
      .then((lists) => {
        if (cancelled) return;
        setResult({
          key,
          houses: unpublishedWeekHouses({ sites, shifts: lists.flat(), weekStart }),
        });
      })
      .catch(() => {
        // Unverified: show nothing rather than a guess.
        if (!cancelled) setResult({ key, houses: [] });
      });
    return () => {
      cancelled = true;
    };
    // sites is re-derived each render; scopeKey carries its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.userId, canPublish, scopeKey]);

  if (!canPublish || !result || result.key !== scopeKey || result.houses.length === 0) return null;
  const houses = result.houses;
  const range = `${dayHeading(weekStart)} to ${dayHeading(addIsoDays(weekStart, 6))}`;

  return (
    <section className="unpublished-week-alert" role="alert" aria-labelledby="unpublished-week-title">
      <CalendarX2 size={22} aria-hidden="true" className="unpublished-week-icon" />
      <div className="unpublished-week-body">
        <h2 id="unpublished-week-title">
          {houses.every((house) => house.publishedCount > 0)
            ? houses.length === 1
              ? "This week's schedule is only partly published"
              : `This week's schedule is only partly published at ${houses.length} homes`
            : houses.length === 1
              ? "This week's schedule is not published"
              : `This week's schedule is not fully published at ${houses.length} homes`}
        </h2>
        <p className="unpublished-week-range">Week of {range}</p>
        <ul>
          {houses.map((house) => (
            <li key={house.siteId}>{unpublishedWeekLine(house)}</li>
          ))}
        </ul>
        <p>
          Open Team Schedule and use Review and publish. Staff are notified the moment a shift is published to them.
        </p>
        <button type="button" className="button primary" onClick={onOpenTeamSchedule}>
          Open Team Schedule
        </button>
      </div>
    </section>
  );
}
