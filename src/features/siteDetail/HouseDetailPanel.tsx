/** Issue #98 — the records behind a house tile, in the shared side panel. */
import { ArrowUpRight } from "lucide-react";
import { Badge, Empty, Modal } from "../../components";
import type { ChartPerson } from "../../navigation/routes";
import type { HouseCheck, HouseDetail } from "./houseChecks";
import "./houseChecks.css";

export function HouseCheckTiles({
  checks,
  houseName,
  onOpen,
}: {
  checks: HouseCheck[];
  houseName: string;
  onOpen: (check: HouseCheck) => void;
}) {
  return (
    <ul className="house-checks" aria-label={`${houseName} checks`}>
      {checks.map((check) => (
        <li key={check.kind}>
          <button type="button" className="house-check" onClick={() => onOpen(check)}>
            <span>{check.label}</span>
            <strong>{check.value}</strong>
            {check.sub && <small>{check.sub}</small>}
            <Badge status={check.status} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function HouseDetailPanel({
  detail,
  houseName,
  failed = false,
  onAgain,
  onClose,
  onOpenIndividual,
  onOpenTab,
}: {
  detail: HouseDetail;
  houseName: string;
  failed?: boolean;
  onAgain?: () => void;
  onClose: () => void;
  onOpenIndividual: (person: ChartPerson) => void;
  /** Goes to the full record. Omitted where the viewer has no such tab. */
  onOpenTab?: () => void;
}) {
  return (
    <Modal title={detail.title} onClose={onClose} side>
      <p className="muted">{houseName}</p>
      {detail.note && <p>{detail.note}</p>}
      {detail.rows.length === 0 ? (
        <Empty title={failed ? "Could not load" : "Nothing to show"} text={detail.empty} mark="quiet" />
      ) : (
        <ul className="record-list">
          {detail.rows.map((row) => (
            <li key={row.id} className="record-row house-detail-row">
              <div>
                {row.individualId ? (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onOpenIndividual({ individualId: row.individualId! })}
                  >
                    {row.title} <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <strong>{row.title}</strong>
                )}
                {row.detail && <p className="muted">{row.detail}</p>}
              </div>
              {row.status && <Badge status={row.status} />}
            </li>
          ))}
        </ul>
      )}
      <div className="house-detail-actions">
        {failed && onAgain && <button type="button" className="button" onClick={onAgain}>Try again</button>}
        {onOpenTab && <button type="button" className="button" onClick={onOpenTab}>Open the full record</button>}
      </div>
    </Modal>
  );
}
