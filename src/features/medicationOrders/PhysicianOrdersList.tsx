/**
 * PhysicianOrdersList — the Individual's standing physician orders, shown
 * inside the physician-orders renewal card on the chart.
 *
 * Lines arrive from activated document items (PCSP / signed annual order)
 * or a manager adds them here. The annual cycle itself stays on the
 * renewal card; this is the list behind it, grouped the way the order
 * letter reads (supplies, equipment, diet, clinical).
 *
 * Anyone who can read the chart sees the list; adding and discontinuing
 * need documents.review (the same gate as activating extracted items).
 */
import { useCallback, useEffect, useId, useState } from "react";
import { useNewestRead } from "../../data/newestRead";
import { useOnSavedElsewhere } from "../../data/savedElsewhere";
import { Plus, XCircle } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { can } from "../../data/status";
import { formatDate } from "../../components";
import { confirmDialog } from "../../components/ConfirmDialog";
import OrderForm, { useReturnFocus } from "./OrderForm";
import PhysicianOrderLetterPanel from "./PhysicianOrderLetterPanel";
import {
  PHYSICIAN_ORDER_CATEGORIES,
  PHYSICIAN_ORDER_CATEGORY_LABELS,
  type PhysicianOrderCategory,
  type PhysicianOrderLine,
} from "../../data/documents";

const SOURCE_LABELS: Record<PhysicianOrderLine["source"], string> = {
  pcsp: "From PCSP",
  annual_order: "From signed order",
  manual: "Added by manager",
};

/** Active lines grouped in letter order; empty groups dropped. */
export function groupOrders(
  orders: PhysicianOrderLine[],
): { category: PhysicianOrderCategory; lines: PhysicianOrderLine[] }[] {
  return PHYSICIAN_ORDER_CATEGORIES.map((category) => ({
    category,
    lines: orders
      .filter((o) => o.status === "active" && o.category === category)
      .sort((a, b) => a.description.localeCompare(b.description)),
  })).filter((g) => g.lines.length > 0);
}

export default function PhysicianOrdersList({
  individualId,
  renewalId,
}: {
  individualId: string;
  /** The physician-orders renewal; when set, the renewal letter panel shows. */
  renewalId?: string;
}) {
  const { api, session, refresh } = useData();
  const canManage = !!session && can(session, "documents.review");
  const [orders, setOrders] = useState<PhysicianOrderLine[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [category, setCategory] = useState<PhysicianOrderCategory>("supply");
  const [description, setDescription] = useState("");
  const [frequency, setFrequency] = useState("");
  const [quantity, setQuantity] = useState("");
  const addButtonId = useId();
  const returnFocus = useReturnFocus(busy);

  function closeAdd() {
    returnFocus(addButtonId);
    setAdding(false);
  }

  const reads = useNewestRead();
  const load = useCallback(async (quiet = false) => {
    const newest = reads.start();
    try {
      const rows = await api.listPhysicianOrders(individualId);
      if (newest()) setOrders(rows);
    } catch (err) {
      if (quiet || !newest()) return;
      setError((err as Error).message || "Could not load physician orders.");
    }
  }, [api, individualId, reads]);

  useEffect(() => {
    void load();
    return reads.drop;
  }, [load, reads]);
  useOnSavedElsewhere((kind) => {
    if (kind === "orderLetters") void load(true);
  });

  async function add() {
    if (!description.trim()) {
      setError("Describe the order.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.addPhysicianOrder({
        individualId,
        category,
        description: description.trim(),
        frequency: frequency.trim() || null,
        quantity: quantity.trim() || null,
      });
      setDescription("");
      setFrequency("");
      setQuantity("");
      closeAdd();
      await load();
      // Equipment orders add a monthly check row elsewhere on the chart.
      if (category === "equipment") await refresh();
    } catch (err) {
      setError((err as Error).message || "Could not add the order.");
    } finally {
      setBusy(false);
    }
  }

  async function discontinue(order: PhysicianOrderLine) {
    const ok = await confirmDialog({
      title: `Discontinue ${order.description}?`,
      body:
        order.category === "equipment"
          ? "The order leaves the active list and its monthly equipment check stops. This is recorded in the audit trail."
          : "The order leaves the active list. This is recorded in the audit trail.",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await api.discontinuePhysicianOrder(order.id);
      await load();
      // Its line, and the button that was pressed, are gone.
      returnFocus(addButtonId);
      if (order.adaptiveEquipmentId) await refresh();
    } catch (err) {
      setError((err as Error).message || "Could not discontinue the order.");
    } finally {
      setBusy(false);
    }
  }

  if (orders === null && !error) return <p className="stack-help">Loading orders…</p>;

  const groups = groupOrders(orders ?? []);
  const discontinued = (orders ?? []).filter((o) => o.status === "discontinued");

  return (
    <div className="physician-order-lines" aria-label="Physician orders on file">
      <h4 className="section-label">Orders on file</h4>
      {groups.length === 0 && (
        <p className="stack-help">
          No orders yet. Activate orders from a PCSP or signed annual order, or add them here.
        </p>
      )}
      {groups.map((group) => (
        <div key={group.category} className="physician-order-group">
          <h5>{PHYSICIAN_ORDER_CATEGORY_LABELS[group.category]}</h5>
          <ul>
            {group.lines.map((order) => (
              <li key={order.id}>
                <span>
                  <strong>{order.description}</strong>
                  {order.quantity ? ` · ${order.quantity}` : ""}
                  {order.frequency ? ` · ${order.frequency}` : ""}
                  <span className="stack-help">
                    {" "}
                    · {SOURCE_LABELS[order.source]}
                    {order.lastSignedOn ? ` · Signed ${formatDate(order.lastSignedOn)}` : ""}
                    {order.adaptiveEquipmentId ? " · On monthly equipment checks" : ""}
                  </span>
                </span>
                {canManage && (
                  <button
                    type="button"
                    className="button small"
                    disabled={busy}
                    onClick={() => void discontinue(order)}
                  >
                    <XCircle size={14} /> Discontinue
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {discontinued.length > 0 && (
        <details>
          <summary>Discontinued ({discontinued.length})</summary>
          <ul>
            {discontinued.map((order) => (
              <li key={order.id}>
                {order.description}
                {order.discontinuedOn ? ` · Stopped ${formatDate(order.discontinuedOn)}` : ""}
                {order.discontinuedReason ? ` · ${order.discontinuedReason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {canManage && !adding && (
        <button id={addButtonId} type="button" className="button small" onClick={() => setAdding(true)}>
          <Plus size={14} /> Add an order
        </button>
      )}
      {canManage && adding && (
        <OrderForm
          className="doc-form"
          label="Add a physician order"
          busy={busy}
          onSubmit={() => void add()}
          onClose={closeAdd}
        >
          <label>
            Order type
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as PhysicianOrderCategory)}
            >
              {PHYSICIAN_ORDER_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {PHYSICIAN_ORDER_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Order
            <input
              value={description}
              placeholder="e.g. Shower chair"
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label>
            Quantity (optional)
            <input value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <label>
            How often (optional)
            <input
              value={frequency}
              placeholder="e.g. Daily, as needed"
              onChange={(e) => setFrequency(e.target.value)}
            />
          </label>
          <div className="chart-actions">
            <button type="submit" className="button primary small" disabled={busy}>
              {busy ? "Adding…" : "Add order"}
            </button>
            <button type="button" className="button small" disabled={busy} onClick={closeAdd}>
              Cancel
            </button>
          </div>
        </OrderForm>
      )}
      {renewalId && (
        <PhysicianOrderLetterPanel
          individualId={individualId}
          renewalId={renewalId}
          orders={orders ?? []}
          onSigned={load}
        />
      )}
    </div>
  );
}
