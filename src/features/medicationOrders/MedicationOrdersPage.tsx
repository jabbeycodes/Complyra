/**
 * MedicationOrdersPage — the agency-wide medication order worklist + expiring
 * orders report.
 *
 * Two surfaces in one page, across every Individual the viewer may read:
 *  - Draft orders awaiting a nurse / Program Manager review and activation.
 *  - Active orders whose end / review date is approaching or past (the
 *    expiring report), printable with the Complyrer record mark. Opening this
 *    worklist also raises the expiring / expired alert for the nurse and
 *    Program Manager (no cron: the alert fires when a reviewer looks).
 * "Individuals" wording only.
 *
 * T446 / D61: the draft queue is the activation queue — it lists EVERY
 * pending draft on every Individual the viewer may read (manual drafts and
 * PCSP-extracted ones), with each draft's script status, and it reloads
 * whenever the tab regains focus or the person asks, so a draft written on
 * a chart in another tab is never missing here. Only an RN activates; other
 * viewers see the queue read-only with that said in words.
 *
 * New order (RN only) asks which Individual and opens that chart with its own
 * order form open. The form lives on the chart alone, where the allergies it
 * checks against are.
 */
import { plainText } from "../../data/plainText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { Download, FileWarning, PlusCircle, Printer, RefreshCw, TriangleAlert } from "lucide-react";
import { Empty, PageHeading, formatDateLong } from "../../components";
import { useData } from "../../data/DataProvider";
import { canManageMedicationOrders, canViewMedicationOrders } from "../../data/permissions";
import type { ChartPerson } from "../../navigation/routes";
import { NEW_MED_ORDER_ID } from "../sectionLinks";
import MedicationScriptLink from "./MedicationScriptLink";
import OrderForm, { useReturnFocus } from "./OrderForm";
import { orderActiveWithoutScript } from "../../data/medicationOrders";
import { runPrintable } from "../../data/openFile";
import {
  buildMedicationOrdersReportPdf,
  medicationOrdersReportFileName,
} from "../../pdf/medicationOrdersReportPdf";
import type { MedicationOrderExpiry, MedicationOrderView } from "../../data/types";
import { personLabel } from "../../components/personLabel";

const EXPIRY_LABEL: Record<MedicationOrderExpiry, string> = {
  expired: "Past review date",
  expiring: "Review due soon",
  ok: "On schedule",
};

function reviewPhrase(order: MedicationOrderView) {
  if (order.daysUntilReview === null) return "Open-ended";
  const days = order.daysUntilReview;
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} past review`;
  if (days === 0) return "Review due today";
  return `${days} day${days === 1 ? "" : "s"} until review`;
}

const NEW_ORDER_BUTTON_ID = "med-orders-page-new";

interface OrderPerson {
  id: string;
  name: string;
  site?: string;
  dateOfBirth?: string;
}

/** Which Individual the new order is for. */
function NewOrderPicker({
  individuals,
  onPick,
  onClose,
}: {
  individuals: readonly OrderPerson[];
  onPick: (person: OrderPerson) => void;
  onClose: () => void;
}) {
  const [id, setId] = useState("");
  const people = [...individuals].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <OrderForm
      className="renewal-upload"
      label="New medication order"
      busy={false}
      onSubmit={() => {
        const person = people.find((row) => row.id === id);
        if (person) onPick(person);
      }}
      onClose={onClose}
    >
      <label>
        Individual
        <select value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="">Choose an Individual</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {personLabel(person, people, ["site"])}{person.site ? ` · ${person.site}` : ""}
            </option>
          ))}
        </select>
      </label>
      <p className="stack-help">The order form opens on this Individual's chart.</p>
      <div className="chart-actions" style={{ marginBottom: 24 }}>
        <button className="button primary" type="submit">
          Open order form
        </button>
        <button className="button" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </OrderForm>
  );
}

export default function MedicationOrdersPage({
  individuals,
  onOpenPerson,
}: {
  /** The people whose charts this viewer can open. */
  individuals: readonly OrderPerson[];
  onOpenPerson: (person: ChartPerson, sectionId?: string) => void;
}) {
  const { api, session, workspace } = useData();
  const [orders, setOrders] = useState<MedicationOrderView[] | null>(null);
  const [error, setError] = useState("");

  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const returnFocus = useReturnFocus(false);

  const reads = useNewestRead();
  const load = useCallback(async (quiet = false) => {
    const newest = reads.start();
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    try {
      const rows = await api.listMedicationOrderWorklist();
      if (newest()) setOrders(rows);
    } catch (err) {
      if (!quiet && newest()) setError((err as Error).message);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [api, reads]);
  // Two windows side by side: neither event below fires, so the save's own
  // signal is what reads the list again. An order save reloads the workspace.
  useOnSavedElsewhere((kind) => {
    if (kind === "workspace") void load(true);
  });

  useEffect(() => {
    setOrders(null);
    setError("");
    const newest = reads.start();
    api
      .listMedicationOrderWorklist()
      .then((rows) => newest() && setOrders(rows))
      .catch((err) => newest() && setError((err as Error).message));
    // T446: a draft written on a chart in another tab (or by another RN)
    // shows up as soon as this tab is looked at again.
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      reads.drop();
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [api, load, reads]);

  const drafts = useMemo(
    () => (orders ?? []).filter((order) => order.status === "draft"),
    [orders],
  );
  // T613: legacy active orders with no script (flagged, never deactivated).
  const missingScript = useMemo(
    () => (orders ?? []).filter((order) => orderActiveWithoutScript(order)),
    [orders],
  );
  const expiring = useMemo(
    () =>
      (orders ?? []).filter(
        (order) => order.status === "active" && order.expiry !== "ok",
      ),
    [orders],
  );

  if (!session || !canViewMedicationOrders(session.roleKey)) {
    return (
      <Empty
        title="Medication orders"
        text="You don't have access to medication orders."
      />
    );
  }
  const viewer = session;
  const isRn = canManageMedicationOrders(session.roleKey);

  async function printReport(mode: "download" | "print") {
    setError("");
    try {
      await runPrintable(mode, () => {
        const generatedAt = new Date().toISOString();
        const doc = buildMedicationOrdersReportPdf({
          agencyName: viewer.agencyName,
          orders: expiring,
          generatedByName: viewer.fullName,
          generatedAt,
          logoDataUrl: workspace?.branding.logoUrl ?? null,
        });
        return { name: medicationOrdersReportFileName(generatedAt), blob: doc.output("blob") as Blob };
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="medication-orders-page">
      <PageHeading
        title="Medication orders"
        description="Draft orders awaiting RN activation and active orders due for prescriber review."
      />
      <div className="chart-actions" style={{ marginBottom: 12 }}>
        {isRn && individuals.length > 0 && !picking && (
          <button
            id={NEW_ORDER_BUTTON_ID}
            className="button primary"
            onClick={() => setPicking(true)}
          >
            <PlusCircle size={16} aria-hidden="true" /> New order
          </button>
        )}
        <button className="button" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} aria-hidden="true" /> {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {isRn && picking && (
        <NewOrderPicker
          individuals={individuals}
          onPick={(person) => onOpenPerson({ individualId: person.id }, NEW_MED_ORDER_ID)}
          onClose={() => {
            returnFocus(NEW_ORDER_BUTTON_ID);
            setPicking(false);
          }}
        />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {/* T631: the page tells its four states apart. Until the worklist
          answers, no section (and no "(0)") is drawn: zero is a result, and
          an unloaded list has none. A load failure says so with a retry.
          An empty worklist says plainly that no orders exist in scope. */}
      {orders === null && !error && (
        <Empty
          loading
          title="Loading medication orders…"
          text="Checking every Individual you can see for draft and active orders."
        />
      )}
      {orders === null && error && (
        <Empty
          title="Medication orders couldn't be loaded"
          text="Nothing below is a result yet: the list did not load. Try again."
          actions={
            <button className="button" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={16} aria-hidden="true" /> Try again
            </button>
          }
        />
      )}
      {orders !== null && orders.length === 0 && (
        <Empty
          title="No medication orders in your scope"
          text="No Individual you can see has a draft or active medication order. Orders appear here once one is written on a chart."
        />
      )}

      {orders !== null && orders.length > 0 && (
      <>
      <section aria-labelledby="orders-expiring-heading" style={{ marginBottom: 24 }}>
        <div className="chart-widget-head">
          <h2 id="orders-expiring-heading">
            {expiring.length > 0 && <TriangleAlert size={18} aria-hidden="true" />} Due for review (
            {expiring.length})
          </h2>
          {expiring.length > 0 && (
            <div className="chart-actions">
              <button className="button" onClick={() => void printReport("download")}>
                <Download size={16} /> Download report
              </button>
              <button className="button" onClick={() => void printReport("print")}>
                <Printer size={16} /> Print report
              </button>
            </div>
          )}
        </div>
        {expiring.length === 0 && (
          <Empty
            mark="check"
            title="No orders due for review"
            text="No active orders are approaching or past their end / review date."
          />
        )}
        {expiring.map((order) => (
          <article key={order.id} className="obligation-card med-card">
            <header>
              <span className="kind-pill scheduled">{EXPIRY_LABEL[order.expiry]}</span>
              <h3>
                {order.medicationName} {order.dose}
              </h3>
            </header>
            <p>
              <button className="table-title" onClick={() => onOpenPerson(order)}>
                {plainText(order.individualName)}
              </button>
              {order.siteName ? ` · ${order.siteName}` : ""} · {reviewPhrase(order)}
            </p>
            <p className="muted">
              Prescriber {order.prescriberName}
              {order.endReviewDate
                ? ` · Review ${formatDateLong(order.endReviewDate)}`
                : ""}
            </p>
          </article>
        ))}
      </section>

      {missingScript.length > 0 && (
        <section aria-labelledby="orders-missing-script-heading" style={{ marginBottom: 24 }}>
          <div className="chart-widget-head">
            <h2 id="orders-missing-script-heading">
              <FileWarning size={18} aria-hidden="true" /> Active orders missing a script (
              {missingScript.length})
            </h2>
          </div>
          <p className="stack-help">
            {isRn
              ? "These were activated before scripts were required. They stay active so no dose is interrupted. Open the chart and upload each prescription (script)."
              : "These were activated before scripts were required. They stay active; an RN needs to upload each prescription (script)."}
          </p>
          {missingScript.map((order) => (
            <article key={order.id} className="obligation-card med-card">
              <header>
                <span className="kind-pill scheduled">Script missing</span>
                <h3>
                  {order.medicationName} {order.dose}
                </h3>
              </header>
              <p>
                <button className="table-title" onClick={() => onOpenPerson(order)}>
                  {plainText(order.individualName)}
                </button>
                {order.siteName ? ` · ${order.siteName}` : ""} · Active
              </p>
              <div className="chart-actions">
                <button className="button" onClick={() => onOpenPerson(order)}>
                  {isRn ? "Open chart to upload the script" : "Open chart"}
                </button>
              </div>
            </article>
          ))}
        </section>
      )}

      <section aria-labelledby="orders-drafts-heading">
        <div className="chart-widget-head">
          <h2 id="orders-drafts-heading">Draft orders awaiting RN activation ({drafts.length})</h2>
        </div>
        {drafts.length > 0 && (
          <p className="stack-help">
            {isRn
              ? "Open the chart to check the draft against its prescription (script) and activate it. A draft cannot activate until its script is uploaded."
              : "Only an RN activates medication orders. These drafts are waiting for an RN."}
          </p>
        )}
        {drafts.length === 0 && (
          <Empty
            mark="none"
            title="No draft orders"
            text="Every medication order has been activated or discontinued."
          />
        )}
        {drafts.map((order) => (
          <article key={order.id} className="obligation-card med-card">
            <header>
              <span className={`kind-pill ${order.isPrn ? "prn" : "scheduled"}`}>
                {order.isPrn ? "PRN" : "Scheduled"}
              </span>
              <h3>
                {order.medicationName} {order.dose}
              </h3>
            </header>
            <p>
              <button className="table-title" onClick={() => onOpenPerson(order)}>
                {plainText(order.individualName)}
              </button>
              {order.siteName ? ` · ${order.siteName}` : ""} · {order.route}
            </p>
            <p className="muted">
              Prescriber {order.prescriberName} · Reason: {order.reason}
              {order.source === "pcsp" ? " · From the PCSP" : ""}
            </p>
            {order.prescriptionFileId ? (
              <MedicationScriptLink
                fileId={order.prescriptionFileId}
                medicationName={order.medicationName}
              />
            ) : (
              <p className="med-script-needed" role="status">
                <FileWarning size={16} aria-hidden="true" />
                <span>No script yet — needed before this order can be activated.</span>
              </p>
            )}
            <div className="chart-actions">
              <button className="button" onClick={() => onOpenPerson(order)}>
                {isRn ? "Open chart to activate" : "Open chart"}
              </button>
            </div>
          </article>
        ))}
      </section>
      </>
      )}
    </div>
  );
}
