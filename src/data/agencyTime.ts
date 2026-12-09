/**
 * The agency clock — ONE place that decides which calendar day an instant
 * belongs to and how a stored instant reads as a wall-clock time.
 *
 * Zone rule (T1, 2026-12-06): every agency-scoped "today", day bucket, and
 * time-of-day rendering uses the AGENCY time zone — never the UTC date of
 * the stored instant, and never the viewer's device zone. Two people looking
 * at the same punch from different states must see the same day and the same
 * time. AGENCY_TIME_ZONE is the zone every existing agency-day helper
 * (todayStamp, centralTodayIso, punchDayRange, the SQL sweeps and the audit
 * detail writers via private.agency_time_text) already reads; the stored
 * agencies.timezone column is not consulted yet (issue #363 tracks wiring
 * it) — when it is, resolveAgencyTimeZone is the seam.
 *
 * Input convention for stored timestamps:
 *  - A zone-qualified instant ("…Z" or "…+00:00", what both stores write and
 *    what Postgres timestamptz returns) is converted into the agency zone.
 *  - A plain date ("YYYY-MM-DD") or a zone-less wall-clock string
 *    ("YYYY-MM-DDTHH:MM[:SS]") is already agency wall-clock text and is read
 *    as written.
 */

export const AGENCY_TIME_ZONE = "America/Chicago";

const ZONED_INSTANT = /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** True when the string names a real instant (carries Z or a UTC offset). */
export function isZonedInstant(iso: string): boolean {
  return ZONED_INSTANT.test(iso.trim());
}

/** A valid IANA zone name, or the agency default. */
export function resolveAgencyTimeZone(stored?: string | null): string {
  const candidate = (stored ?? "").trim();
  if (!candidate) return AGENCY_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return AGENCY_TIME_ZONE;
  }
}

function zonedParts(when: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(when);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const hour = read("hour") === "24" ? "00" : read("hour");
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    hour,
    minute: read("minute"),
    second: read("second"),
  };
}

/** The agency calendar day (YYYY-MM-DD) for an instant. */
export function agencyToday(now: Date = new Date(), timeZone: string = AGENCY_TIME_ZONE): string {
  return zonedParts(now, timeZone).date;
}

/**
 * The agency calendar day (YYYY-MM-DD) a stored timestamp belongs to.
 * Zone-qualified instants are converted; plain dates and zone-less wall-clock
 * strings are read as written (see the module note).
 */
export function agencyDateKey(iso: string, timeZone: string = AGENCY_TIME_ZONE): string {
  if (!isZonedInstant(iso)) return iso.slice(0, 10);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return zonedParts(d, timeZone).date;
}

/** "HH:MM" (24-hour) agency wall-clock time of a stored timestamp. */
export function agencyClockHHMM(iso: string, timeZone: string = AGENCY_TIME_ZONE): string {
  if (!isZonedInstant(iso)) return iso.slice(11, 16);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  const p = zonedParts(d, timeZone);
  return `${p.hour}:${p.minute}`;
}

/**
 * UTC milliseconds of a wall-clock moment in a zone. minutesOfDay may run
 * past midnight (1440 = the next day's 00:00). DST-safe: re-reads the offset
 * at the guessed instant.
 */
export function agencyWallTimeMs(
  isoDate: string,
  minutesOfDay: number,
  timeZone: string = AGENCY_TIME_ZONE,
): number {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  const utcGuess = Date.UTC(year, (month || 1) - 1, day || 1, 0, minutesOfDay);
  const p = zonedParts(new Date(utcGuess), timeZone);
  const [py, pm, pd] = p.date.split("-").map(Number);
  const shown = Date.UTC(py, pm - 1, pd, Number(p.hour), Number(p.minute), Number(p.second));
  const first = utcGuess - (shown - utcGuess);
  // Second pass settles guesses that straddle a DST change.
  const q = zonedParts(new Date(first), timeZone);
  const [qy, qm, qd] = q.date.split("-").map(Number);
  const shownAgain = Date.UTC(qy, qm - 1, qd, Number(q.hour), Number(q.minute), Number(q.second));
  return first - (shownAgain - utcGuess);
}

/**
 * Real UTC instants bounding agency calendar days [startsOn … endsOn]
 * (inclusive), as ISO strings — the range to pass to listPunches /
 * listShifts instead of the zone-less `${day}T00:00:00` text, which the
 * hosted store reads in UTC and so drops every evening punch.
 */
export function agencyDaysRange(
  startsOn: string,
  endsOn: string = startsOn,
  timeZone: string = AGENCY_TIME_ZONE,
): { from: string; to: string } {
  return {
    from: new Date(agencyWallTimeMs(startsOn, 0, timeZone)).toISOString(),
    to: new Date(agencyWallTimeMs(endsOn, 24 * 60, timeZone) - 1).toISOString(),
  };
}

/** One agency calendar day as a UTC instant range. */
export function agencyDayRange(
  day: string,
  timeZone: string = AGENCY_TIME_ZONE,
): { from: string; to: string } {
  return agencyDaysRange(day, day, timeZone);
}

/** Short zone label for the instant ("CST" / "CDT"). */
export function agencyZoneLabel(
  iso: string | Date = new Date(),
  timeZone: string = AGENCY_TIME_ZONE,
): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "";
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(d)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? "";
}

function asInstant(iso: string): Date | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "7:05 PM" in the agency zone. */
export function formatAgencyTime(iso: string, timeZone: string = AGENCY_TIME_ZONE): string {
  const d = asInstant(iso);
  if (!d) return iso;
  if (!isZonedInstant(iso)) {
    // Wall-clock text: render the written time, no conversion.
    const hhmm = iso.slice(11, 16);
    if (!/^\d{2}:\d{2}$/.test(hhmm)) return iso;
    const [h, m] = hhmm.split(":").map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
}

/** "Dec 6, 2026" (or "Dec 6" with year=false) on the agency calendar. */
export function formatAgencyDate(
  iso: string,
  options: { year?: boolean } = {},
  timeZone: string = AGENCY_TIME_ZONE,
): string {
  const day = agencyDateKey(iso, timeZone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return iso;
  // Noon UTC of the agency day, rendered in UTC: the label is the day itself.
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(options.year === false ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/**
 * "Dec 6, 7:05 PM CST" — the activity-log / audit rendering. Always names the
 * zone so a reader in another state never mistakes it for their own clock.
 */
export function formatAgencyDateTime(iso: string, timeZone: string = AGENCY_TIME_ZONE): string {
  const d = asInstant(iso);
  if (!d) return iso;
  const date = formatAgencyDate(iso, { year: false }, timeZone);
  const time = formatAgencyTime(iso, timeZone);
  const zone = isZonedInstant(iso) ? agencyZoneLabel(d, timeZone) : "";
  return zone ? `${date}, ${time} ${zone}` : `${date}, ${time}`;
}

/**
 * A datetime-local form value ("2026-12-06T19:00") read as AGENCY wall-clock
 * time → ISO instant. A manager in another state typing "7:00 PM" for a
 * punch at the house means 7:00 PM house time, the same clock every list,
 * log line, and timecard shows.
 */
export function agencyInputToIso(value: string, timeZone: string = AGENCY_TIME_ZONE): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!m) return null;
  const ms = agencyWallTimeMs(m[1], Number(m[2]) * 60 + Number(m[3]), timeZone);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** ISO instant → datetime-local value on the agency clock ("2026-12-06T19:00"). */
export function isoToAgencyInput(iso: string, timeZone: string = AGENCY_TIME_ZONE): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (!isZonedInstant(iso)) return iso.slice(0, 16);
  const p = zonedParts(d, timeZone);
  return `${p.date}T${p.hour}:${p.minute}`;
}
