import { useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import { gerOverdueKinds, type GerReport } from "../../data/ger";
import { gerToldText, type GerOverdueNotice } from "../../data/ownership";

/**
 * Who was told about each overdue report in a list. A failed read says so: it
 * must not look like "nobody was told".
 */
export function useGerOverdueNotices(reports: GerReport[] | null) {
  const { api, session } = useData();
  const [notices, setNotices] = useState<GerOverdueNotice[] | "failed" | null>(null);
  useEffect(() => {
    if (!reports) return;
    const ids = reports.filter((r) => gerOverdueKinds(r).length > 0).map((r) => r.id);
    if (ids.length === 0) return setNotices([]);
    let live = true;
    api.getGerOverdueNotices(ids).then(
      (rows) => { if (live) setNotices(rows); },
      () => { if (live) setNotices("failed"); },
    );
    return () => { live = false; };
  }, [api, reports]);

  /** For an overdue row: "Notified: …", "Nobody has been notified yet", or nothing. */
  return (report: GerReport): { complete: boolean; text: string } => {
    const overdue = gerOverdueKinds(report);
    if (overdue.length === 0 || notices === null) return { complete: true, text: "" };
    if (notices === "failed") return { complete: true, text: "Who was notified could not be loaded" };
    return gerToldText(overdue, notices.filter((n) => n.gerId === report.id), session?.agencyIdentity?.timezone);
  };
}
