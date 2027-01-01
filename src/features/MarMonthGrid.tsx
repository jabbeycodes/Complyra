/**
 * The MAR monthly grid: an Individual's medications as rows (one per
 * scheduled dose time, then PRN meds), the month's days as columns. Built
 * only from the records the daily MAR already writes (see data/marMonth).
 *
 * Beyond a paper-style month grid, it:
 *  - shows each row's adherence (given of due) and its gaps,
 *  - flags a dose past the agency's window with nothing recorded as "?",
 *  - opens any cell to say who recorded it, when, and why (late reasons,
 *    refusal reasons, PRN reasons),
 *  - filters to rows with gaps, and
 *  - prints landscape for audits with a legend and a staff initials key.
 *
 * Read-only: recording still happens on the daily MAR, which owns the
 * dose-window and late-entry rules.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Empty } from "../components";
import PrintBrandHeader from "../components/PrintBrandHeader";
import { useData } from "../data/DataProvider";
import { useDosesSavedElsewhere } from "../data/savedElsewhere";
import {
  MAR_CELL_LABEL,
  MAR_LEGEND,
  MAR_CELL_CODE,
  MAR_CELL_DEFINITION,
  buildMarMonth,
  monthDays,
  monthLabel,
  prnDoseLines,
  shiftMonth,
  type MarCell,
  type MarMonthRow,
} from "../data/marMonth";
import { useOperatingRules } from "./employeeHub/useOvertimeLines";
import { centralNowHhmm, centralTodayIso, formatCentralTime, formatDoseTime, formatIsoDay } from "./mobile/mar";
import type {
  MedDoseMark,
  MedInventoryView,
  MedicationOrder,
  PrnDoseLog,
} from "../data/types";

type RowFilter = "all" | "gaps" | "prn";

interface Loaded {
  inventory: MedInventoryView[];
  marks: MedDoseMark[];
  prnLogs: PrnDoseLog[];
  orders: MedicationOrder[];
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function rowLabel(row: MarMonthRow): string {
  return `${row.medicationName}${row.strength ? ` ${row.strength}` : ""}`;
}

export default function MarMonthGrid({
  individualId,
  individualName,
  siteName,
  logoDataUrl,
  initialMonth,
  variant = "desktop",
}: {
  individualId: string;
  individualName: string;
  siteName?: string;
  logoDataUrl?: string | null;
  /** "YYYY-MM"; defaults to the Central current month. */
  initialMonth?: string;
  variant?: "desktop" | "phone";
}) {
  const { api, session, workspace } = useData();
  const dosesElsewhere = useDosesSavedElsewhere();
  const rules = useOperatingRules(session);
  const todayIso = centralTodayIso();
  const [month, setMonth] = useState(initialMonth ?? todayIso.slice(0, 7));
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<RowFilter>("all");
  const [selected, setSelected] = useState<{ rowKey: string; date: string } | null>(null);

  // Another person or month starts afresh; a change saved here or in another
  // tab is read again in place.
  const page = `${individualId}|${month}`;
  const shownPage = useRef("");
  useEffect(() => {
    let live = true;
    if (shownPage.current !== page) {
      shownPage.current = page;
      setData(null);
      setError("");
      setSelected(null);
    }
    const days = monthDays(month);
    Promise.all([
      api.getMedInventory(individualId),
      api.getMedDoseMarksInRange(individualId, days[0], days[days.length - 1]),
      // PRN history and orders enrich the grid; a failed read leaves those
      // parts empty rather than blocking the scheduled doses.
      api.listPrnDoses(individualId).catch(() => [] as PrnDoseLog[]),
      api.listMedicationOrders(individualId).catch(() => [] as MedicationOrder[]),
    ])
      .then(([inventory, marks, prnLogs, orders]) => {
        if (live) setData({ inventory, marks, prnLogs, orders });
      })
      .catch((err) => live && setError((err as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, page, workspace, dosesElsewhere]);

  const grid = useMemo(
    () =>
      data
        ? buildMarMonth({
            month,
            inventory: data.inventory,
            marks: data.marks,
            prnLogs: data.prnLogs,
            orders: data.orders,
            todayIso,
            nowMinutes: minutesOf(centralNowHhmm()),
            windowAfterMinutes: rules.medWindowAfterMinutes,
          })
        : null,
    [data, month, todayIso, rules.medWindowAfterMinutes],
  );

  const rows = useMemo(() => {
    if (!grid) return [];
    if (filter === "gaps") {
      return grid.rows.filter((row) =>
        row.cells.some((cell) => ["no_record", "missed", "refused", "held"].includes(cell.status)),
      );
    }
    if (filter === "prn") return grid.rows.filter((row) => row.kind === "prn");
    return grid.rows;
  }, [grid, filter]);

  const prnDoses = useMemo(() => prnDoseLines(month, data?.prnLogs ?? []), [data, month]);

  const selectedRow = selected ? grid?.rows.find((row) => row.key === selected.rowKey) : undefined;
  const selectedCell = selectedRow?.cells.find((cell) => cell.date === selected?.date);

  const rootRef = useRef<HTMLDivElement>(null);

  /**
   * Print a copy of the month attached straight to <body>, outside the app
   * shells: a landscape page is wide enough that the phone shell's own
   * media queries would hide the original (and the page may be scrolled).
   */
  function print() {
    const root = rootRef.current;
    if (!root) return;
    const copy = root.cloneNode(true) as HTMLElement;
    copy.classList.add("mar-month-print-copy");
    document.body.appendChild(copy);
    const pageStyle = document.createElement("style");
    pageStyle.textContent = "@page { size: landscape; margin: 0.35in; }";
    document.head.appendChild(pageStyle);
    document.body.dataset.marMonthPrint = "1";
    const clear = () => {
      delete document.body.dataset.marMonthPrint;
      pageStyle.remove();
      copy.remove();
      window.removeEventListener("afterprint", clear);
    };
    window.addEventListener("afterprint", clear);
    window.setTimeout(() => window.print(), 40);
    window.setTimeout(clear, 60_000);
  }

  const adherence =
    grid && grid.totals.due > 0 ? Math.round((grid.totals.given / grid.totals.due) * 100) : null;
  const isCurrentMonth = month === todayIso.slice(0, 7);

  return (
    <div ref={rootRef} className={`mar-month mar-month-${variant}`}>
      <div className="mar-month-print-head">
        <PrintBrandHeader agencyName={session?.agencyName ?? ""} logoDataUrl={logoDataUrl} />
        <h2>Medication administration record — {monthLabel(month)}</h2>
        <p>
          <strong>{individualName}</strong>
          {siteName ? ` · ${siteName}` : ""} · All times Central · Printed{" "}
          {formatIsoDay(todayIso)} by {session?.fullName ?? "staff"}
        </p>
      </div>

      <div className="mar-month-bar">
        <div className="mar-month-nav">
          <button
            type="button"
            className="button mar-daynav-button"
            aria-label="Previous month"
            onClick={() => setMonth((value) => shiftMonth(value, -1))}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <strong className="mar-month-label" aria-live="polite">
            {monthLabel(month)}
          </strong>
          <button
            type="button"
            className="button mar-daynav-button"
            aria-label="Next month"
            onClick={() => setMonth((value) => shiftMonth(value, 1))}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          {!isCurrentMonth && (
            <button
              type="button"
              className="button mar-daynav-today"
              onClick={() => setMonth(todayIso.slice(0, 7))}
            >
              This month
            </button>
          )}
        </div>
        <ToggleGroup
          className="mar-month-filter"
          aria-label="Rows to show"
          deselectable={false}
          value={[filter]}
          onValueChange={(next) => next[0] && setFilter(next[0] as RowFilter)}
        >
          {(
            [
              ["all", "All"],
              ["gaps", "Gaps only"],
              ["prn", "PRN"],
            ] as [RowFilter, string][]
          ).map(([value, label]) => (
            <Toggle key={value} value={value} className="mar-month-chip">
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
        <button type="button" className="button mar-month-print" onClick={print} disabled={!grid}>
          <Printer size={16} aria-hidden="true" /> Print month
        </button>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!grid && !error && <p className="muted">Loading the month…</p>}

      {grid && (
        <dl className="mar-month-summary">
          <div>
            <dt>Given</dt>
            <dd>
              {grid.totals.given} of {grid.totals.due}
              {adherence !== null ? ` · ${adherence}%` : ""}
            </dd>
          </div>
          <div className={grid.totals.noRecord ? "is-gap" : ""}>
            <dt>No record</dt>
            <dd>{grid.totals.noRecord}</dd>
          </div>
          <div>
            <dt>Refused</dt>
            <dd>{grid.totals.refused}</dd>
          </div>
          <div>
            <dt>Held</dt>
            <dd>{grid.totals.held}</dd>
          </div>
          <div>
            <dt>Wasted</dt>
            <dd>{grid.totals.wasted}</dd>
          </div>
          <div>
            <dt>Missed</dt>
            <dd>{grid.totals.missed}</dd>
          </div>
          <div>
            <dt>On hold</dt>
            <dd>{grid.totals.onHold}</dd>
          </div>
          <div>
            <dt>LOA</dt>
            <dd>{grid.totals.loa}</dd>
          </div>
          <div>
            <dt>PRN given</dt>
            <dd>{grid.totals.prn}</dd>
          </div>
        </dl>
      )}

      {grid && grid.rows.length === 0 && (
        <Empty
          mark="none"
          title="No medications this month"
          text={`No scheduled or PRN medications for ${individualName} in ${monthLabel(month)}.`}
        />
      )}
      {grid && grid.rows.length > 0 && rows.length === 0 && (
        <p className="muted mar-month-none">
          {filter === "gaps" ? "No gaps this month." : "No PRN medications this month."}
        </p>
      )}

      {grid && rows.length > 0 && variant === "phone" && (
        <MarMonthList rows={rows} todayIso={todayIso} />
      )}

      {grid && rows.length > 0 && (
        <div
          className={
            variant === "phone"
              ? "mar-month-scroll mar-month-print-only"
              : "mar-month-scroll"
          }
          role="region"
          aria-label={`Medication grid, ${monthLabel(month)}`}
          tabIndex={0}
        >
          <table className="mar-month-table">
            <caption className="sr-only">
              {individualName} — medication administration, {monthLabel(month)}. Rows are
              medications and dose times; columns are days.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="mar-month-medcol">
                  Medication · time
                </th>
                {grid.days.map((date) => (
                  <th
                    scope="col"
                    key={date}
                    className={date === todayIso ? "is-today" : undefined}
                    aria-label={formatIsoDay(date)}
                  >
                    <span className="mar-month-dow">
                      {formatIsoDay(date).slice(0, 2)}
                    </span>
                    {Number(date.slice(8))}
                  </th>
                ))}
                <th scope="col" className="mar-month-totalcol">
                  Given
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className={row.kind === "prn" ? "is-prn" : undefined}>
                  <th scope="row" className="mar-month-medcol">
                    <span className="mar-month-medname">{rowLabel(row)}</span>
                    <span className="mar-month-medtime">
                      {row.doseTime ? formatDoseTime(row.doseTime) : "As needed (PRN)"}
                      {row.offMar ? " · Discontinued" : ""}
                    </span>
                  </th>
                  {row.cells.map((cell) => (
                    <GridCell
                      key={cell.date}
                      cell={cell}
                      today={cell.date === todayIso}
                      selected={selected?.rowKey === row.key && selected.date === cell.date}
                      label={`${rowLabel(row)}${
                        row.doseTime ? ` ${formatDoseTime(row.doseTime)}` : ""
                      }, ${formatIsoDay(cell.date)}: ${cell.detail}`}
                      onSelect={() => setSelected({ rowKey: row.key, date: cell.date })}
                    />
                  ))}
                  <td className="mar-month-totalcol">
                    {row.kind === "prn" ? (
                      `${row.givenCount}`
                    ) : (
                      <>
                        {row.givenCount}/{row.dueCount}
                        {row.noRecordCount > 0 && (
                          <span className="mar-month-gapcount"> · {row.noRecordCount}?</span>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div
        className={variant === "phone" ? "mar-month-detail mar-month-print-only" : "mar-month-detail"}
        aria-live="polite"
      >
        {selectedRow && selectedCell && (
          <p>
            <strong>
              {rowLabel(selectedRow)}
              {selectedRow.doseTime ? ` · ${formatDoseTime(selectedRow.doseTime)}` : ""} ·{" "}
              {formatIsoDay(selectedCell.date)}
            </strong>
            <br />
            {selectedCell.detail}
          </p>
        )}
      </div>

      {/* Issue #100: a code in a cell cannot carry why a PRN was given and what
          happened after, so each dose is written out. Phone cards already list
          them by day; there this table is for the printed copy. */}
      {grid && prnDoses.length > 0 && filter !== "gaps" && (
        <div
          className={variant === "phone" ? "mar-month-prn mar-month-print-only" : "mar-month-prn"}
          role="region"
          aria-label={`PRN doses, ${monthLabel(month)}`}
          tabIndex={0}
        >
          <table>
            <caption>PRN (as needed) doses</caption>
            <thead>
              <tr>
                <th scope="col">Given</th>
                <th scope="col">Medication</th>
                <th scope="col">By</th>
                <th scope="col">Why</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {prnDoses.map((log) => {
                const row = grid.rows.find((item) => item.medicationId === log.medicationId);
                return (
                  <tr key={log.id}>
                    <td>
                      {formatIsoDay(log.givenOn)}, {formatCentralTime(log.givenAt)}
                    </td>
                    <td>{row ? rowLabel(row) : "Medicine no longer on the MAR"}</td>
                    <td>{log.givenByName || "staff"}</td>
                    <td>{log.reason || "No reason recorded"}</td>
                    <td>
                      {log.result ? (
                        <>
                          {log.result} <small>· {log.resultByName || "staff"}</small>
                        </>
                      ) : (
                        "Not recorded"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {grid && grid.rows.length > 0 && (
        <div className={variant === "phone" ? "mar-month-keys is-phone" : "mar-month-keys"}>
          <ul className="mar-month-legend" aria-label="Legend">
            {MAR_LEGEND.map((status) => (
              <li key={status}>
                <span className={`mar-month-code is-${status}`} aria-hidden="true">
                  {MAR_CELL_CODE[status] || "·"}
                </span>
                {MAR_CELL_LABEL[status]}
              </li>
            ))}
            <li>
              <span className="mar-month-code is-given is-late" aria-hidden="true">
                G
              </span>
              Recorded late
            </li>
          </ul>
          <dl className="mar-month-definitions" aria-label="What each code means">
            {MAR_LEGEND.filter((status) => MAR_CELL_DEFINITION[status]).map((status) => (
              <div key={status} style={{ display: "contents" }}>
                <dt>
                  {MAR_CELL_CODE[status]} · {MAR_CELL_LABEL[status]}
                </dt>
                <dd>{MAR_CELL_DEFINITION[status]}</dd>
              </div>
            ))}
          </dl>
          {grid.staff.length > 0 && (
            <ul className="mar-month-staff" aria-label="Staff initials">
              {grid.staff.map((member) => (
                <li key={member.name}>
                  <strong>{member.initials}</strong> {member.name}
                </li>
              ))}
            </ul>
          )}
          <p className="muted mar-month-rule">
            “No record” means the dose is more than {rules.medWindowAfterMinutes} minutes past its
            time with nothing recorded (your agency’s dose window).
          </p>
        </div>
      )}

      <div className="mar-month-signoff">
        <span>Reviewed by ____________________________</span>
        <span>Signature ____________________________</span>
        <span>Date ____________</span>
      </div>
    </div>
  );
}

function GridCell({
  cell,
  today,
  selected,
  label,
  onSelect,
}: {
  cell: MarCell;
  today: boolean;
  selected: boolean;
  label: string;
  onSelect: () => void;
}) {
  const classes = [
    "mar-month-cell",
    `is-${cell.status}`,
    cell.late ? "is-late" : "",
    today ? "is-today" : "",
    selected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const interactive = cell.status !== "not_ordered" && cell.status !== "not_due";
  return (
    <td className={classes} title={cell.detail}>
      {interactive ? (
        <button type="button" aria-label={label} aria-pressed={selected} onClick={onSelect}>
          <span className="mar-month-cellcode">{cell.code}</span>
          {cell.initials && <span className="mar-month-initials">{cell.initials}</span>}
        </button>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </td>
  );
}

/** Statuses a phone card lists day by day: anything other than a plain given dose. */
const ATTENTION: MarCell["status"][] = [
  "no_record",
  "missed",
  "refused",
  "held",
  "wasted",
  "loa",
  "on_hold",
];

/**
 * Phone month view: one card per medication and dose time. A 31-column grid
 * does not read on a phone, so each card leads with how many doses were
 * given and then lists only the days that need a look, with the reason.
 * The full grid still prints from the phone.
 */
function MarMonthList({ rows, todayIso }: { rows: MarMonthRow[]; todayIso: string }) {
  return (
    <ul className="mar-month-list" aria-label="Medications this month">
      {rows.map((row) => {
        const flagged = row.cells.filter(
          (cell) => ATTENTION.includes(cell.status) || cell.late,
        );
        const prnDays = row.cells.filter((cell) => cell.status === "prn");
        const percent = row.dueCount > 0 ? Math.round((row.givenCount / row.dueCount) * 100) : null;
        return (
          <li key={row.key} className={`mar-month-item${row.noRecordCount ? " has-gap" : ""}`}>
            <div className="mar-month-item-head">
              <div>
                <strong className="mar-month-item-name">{rowLabel(row)}</strong>
                <span className="mar-month-item-time">
                  {row.doseTime ? formatDoseTime(row.doseTime) : "As needed (PRN)"}
                  {row.offMar ? " · Discontinued" : ""}
                </span>
              </div>
              {row.kind === "scheduled" ? (
                <span className="mar-month-item-count">
                  <strong>
                    {row.givenCount}/{row.dueCount}
                  </strong>
                  <small>given</small>
                </span>
              ) : (
                <span className="mar-month-item-count">
                  <strong>{row.givenCount}</strong>
                  <small>{row.givenCount === 1 ? "dose" : "doses"}</small>
                </span>
              )}
            </div>
            {row.kind === "scheduled" && percent !== null && (
              <div
                className="mar-month-meter"
                role="img"
                aria-label={`${percent}% of due doses given`}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
            )}
            {row.kind === "scheduled" &&
              (flagged.length === 0 ? (
                <p className="mar-month-item-ok">
                  {row.dueCount > 0 ? "Every due dose given on time." : "No doses due yet this month."}
                </p>
              ) : (
                <ul className="mar-month-days">
                  {flagged.map((cell) => (
                    <li key={cell.date} className={`is-${cell.status}`}>
                      <span className="mar-month-day">
                        {cell.date === todayIso ? "Today" : formatIsoDay(cell.date)}
                      </span>
                      <span className="mar-month-day-what">
                        <strong>
                          {cell.status === "given" ? "Given late" : MAR_CELL_LABEL[cell.status]}
                        </strong>
                        <small>{cell.detail}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
            {row.kind === "prn" &&
              (prnDays.length === 0 ? (
                <p className="mar-month-item-ok">Not given this month.</p>
              ) : (
                <ul className="mar-month-days">
                  {prnDays.map((cell) => (
                    <li key={cell.date} className="is-prn">
                      <span className="mar-month-day">{formatIsoDay(cell.date)}</span>
                      <span className="mar-month-day-what">
                        <strong>
                          {cell.prnCount > 1 ? `Given ${cell.prnCount} times` : "Given"}
                        </strong>
                        <small>{cell.detail}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
          </li>
        );
      })}
    </ul>
  );
}
