import { useState } from "react";
import PrintDownloadButtons from "../../components/PrintDownloadButtons";
import { monthLabel, shiftMonth } from "../../data/marMonth";
import { centralTodayIso } from "../../data/menuRecords";
import "./monthlyPacket.css";

/** Early in a month the clinician wants the one that just finished. */
export function defaultPacketMonth(today: string): string {
  const month = today.slice(0, 7);
  return Number(today.slice(8, 10)) <= 10 ? shiftMonth(month, -1) : month;
}

/** T690: the clinician monthly packet on the chart Overview. */
export default function MonthlyPacketCard({ load, chosenMonth = "", onMonth }: {
  /** T732: the month already chosen for printing, if any. */
  chosenMonth?: string;
  onMonth?: (month: string) => void;
  load: (month: string) => Promise<{ name: string; blob: Blob }>;
}) {
  const today = centralTodayIso();
  const months = Array.from({ length: 12 }, (_, back) => shiftMonth(today.slice(0, 7), -back));
  const [month, setMonth] = useState(() => (months.includes(chosenMonth) ? chosenMonth : defaultPacketMonth(today)));
  return (
    <section className="monthly-packet" aria-labelledby="monthly-packet-heading">
      <h3 id="monthly-packet-heading">Clinician monthly packet</h3>
      <p>One month of medicines, health records, visits and notes, with space for the doctor or nurse to write and sign.</p>
      <label>
        Month
        <select value={month} onChange={(event) => { setMonth(event.target.value); onMonth?.(event.target.value); }}>
          {months.map((key, back) => (
            <option key={key} value={key}>{monthLabel(key)}{back === 0 ? " (so far)" : ""}</option>
          ))}
        </select>
      </label>
      <div className="print-download-row clear-of-nav">
        <PrintDownloadButtons what={`clinician packet for ${monthLabel(month)}`} load={() => load(month)} />
      </div>
    </section>
  );
}
