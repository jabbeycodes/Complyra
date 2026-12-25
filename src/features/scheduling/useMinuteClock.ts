import { useEffect, useState } from "react";

/**
 * The time now, read again every minute and when the page is looked at again.
 * A schedule left open would otherwise keep offering hours that have since
 * started.
 */
export function useMinuteClock(): Date {
  const [, setTick] = useState(0);
  useEffect(() => {
    const read = () => setTick((value) => value + 1);
    const timer = window.setInterval(read, 60_000);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  return new Date();
}
