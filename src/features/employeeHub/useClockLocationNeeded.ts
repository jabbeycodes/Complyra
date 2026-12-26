import { useEffect, useState } from "react";
import type { ClockLocationRequirement } from "../../data/geofence";

/**
 * D71: will the next phone punch ask for a location? Both Time Clocks use it
 * to say why before the phone's own permission question appears. A failed
 * check says nothing here; the punch itself checks again.
 */
export function useClockLocationNeeded(check?: () => Promise<ClockLocationRequirement>): boolean {
  const [needed, setNeeded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setNeeded(false);
    check?.()
      .then((need) => {
        if (!cancelled) setNeeded(need.required);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [check]);
  return needed;
}
