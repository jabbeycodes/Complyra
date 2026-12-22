/**
 * MeterRing — the one ComplyRer ring behind every score and compliance
 * donut: a slim band with round ends on a soft Paper track, the figure large
 * in Manrope in the middle. Colours come from meterTones.ts.
 */
import { CalendarClock, Check, CircleAlert, Clock3, FileSearch, type LucideIcon } from "lucide-react";
import { METER_COLORS, meterArcs, type MeterSlice, type MeterTone } from "./meterTones";
import "./meter.css";

const RADIUS = 41;
const STROKE = 9;
const GAP = 2.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function MeterRing({
  slices = [],
  total = 0,
  center,
  size = 180,
  className = "status-mix-chart",
  label,
}: {
  slices?: MeterSlice[];
  /** The whole the slices divide; anything they do not cover stays track. */
  total?: number;
  /** The figure, and the word under it (left out of rings too small to read it). */
  center?: { value?: string; label?: string };
  size?: number;
  className?: string;
  /** Accessible name. Without one the ring is decorative: say it in text. */
  label?: string;
}) {
  const word = size >= 100 || !center?.value ? center?.label : undefined;
  return (
    <svg
      className={`meter-ring ${className}`}
      viewBox="0 0 96 96"
      width={size}
      height={size}
      role="img"
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle className="meter-ring-track" cx="48" cy="48" r={RADIUS} strokeWidth={STROKE} />
      {meterArcs(slices, total, CIRCUMFERENCE, STROKE, GAP).map((arc) => (
        <circle
          key={arc.key}
          className="meter-ring-arc"
          cx="48"
          cy="48"
          r={RADIUS}
          strokeWidth={STROKE}
          strokeDasharray={`${arc.dash} ${CIRCUMFERENCE}`}
          strokeDashoffset={-arc.start}
          style={{ stroke: arc.color }}
          transform="rotate(-90 48 48)"
        />
      ))}
      {center?.value && (
        <text x="48" y={word ? 52 : 56.5} textAnchor="middle" className="status-mix-total">
          {center.value}
        </text>
      )}
      {word && (
        <text x="48" y={center?.value ? 65 : 51.5} textAnchor="middle" className="status-mix-total-label">
          {word}
        </text>
      )}
    </svg>
  );
}

const TONE_ICONS: Record<MeterTone, LucideIcon> = {
  good: Check,
  review: FileSearch,
  due: Clock3,
  missing: CircleAlert,
  later: CalendarClock,
};

/** Legend mark: the slice's colour with the status icon in it. */
export function MeterMark({ color }: { color: string }) {
  const tone = (Object.keys(METER_COLORS) as MeterTone[]).find((key) => METER_COLORS[key] === color) ?? "good";
  const Icon = TONE_ICONS[tone];
  return (
    <i className={`meter-mark is-${tone}`} aria-hidden="true">
      <Icon size={14} strokeWidth={2.5} />
    </i>
  );
}
