/**
 * UpcomingShiftHome — D72/T602: the signed-in person's next shift on the
 * phone Home, with "Got it" (T604) and the way into My Schedule. Reads the
 * same HR store as My Schedule; the house name comes from the workspace
 * or, for a house the person cannot otherwise read, shift_site_names.
 *
 * Shown to a DSP always (an empty state says notifications will come);
 * shown to other roles only when they actually have an upcoming shift.
 */
import { useEffect, useMemo, useState } from "react";
import { createHrStore } from "../../data/hrStore";
import type { HrShift } from "../../data/hr";
import type { SessionUser } from "../../data/types";
import { NextShiftCard } from "./ShiftSafeguards";
import { rememberShiftFocus } from "../../data/shiftSafeguards";

export default function UpcomingShiftHome({
  session,
  sites,
  onOpenSchedule,
}: {
  session: SessionUser;
  sites: ReadonlyArray<{ id: string; name: string }>;
  onOpenSchedule: () => void;
}) {
  const store = useMemo(
    () => createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey }),
    [session.agencyId, session.userId, session.roleKey],
  );
  const [next, setNext] = useState<HrShift | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [siteName, setSiteName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const now = Date.now();
    store
      .listShifts(new Date(now - 16 * 3_600_000).toISOString(), new Date(now + 30 * 86_400_000).toISOString())
      .then((rows) => {
        if (cancelled) return;
        const mine = rows
          .filter((row) => row.status === "published" && row.staffId === session.userId && Date.parse(row.endsAt) > now)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        setNext(mine[0] ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [store, session.userId, reload]);

  useEffect(() => {
    if (!next?.siteId) {
      setSiteName(null);
      return;
    }
    const known = sites.find((site) => site.id === next.siteId)?.name;
    if (known) {
      setSiteName(known);
      return;
    }
    let cancelled = false;
    (store.shiftSiteNames?.([next.siteId]) ?? Promise.resolve(new Map<string, string>()))
      .then((names) => {
        if (!cancelled) setSiteName(names.get(next.siteId as string) ?? null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [next, sites, store]);

  if (!loaded) return null;
  if (!next && session.roleKey !== "dsp") return null;

  return (
    <NextShiftCard
      shift={next}
      siteName={siteName}
      busy={busy}
      onAcknowledge={
        next && store.acknowledgeShift
          ? () => {
              setBusy(true);
              void store.acknowledgeShift!(next.id)
                .then(() => setReload((n) => n + 1))
                .catch(() => undefined)
                .finally(() => setBusy(false));
            }
          : undefined
      }
      onOpen={() => {
        if (next) rememberShiftFocus(next.id);
        onOpenSchedule();
      }}
    />
  );
}
