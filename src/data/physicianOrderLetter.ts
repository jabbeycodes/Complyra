/**
 * Physician order letter — shared model (Intake Phase 3).
 *
 * A letter (physician_order_requests row) lists the orders a physician is
 * asked to renew. It is pre-filled from the Individual's standing order list,
 * edited by a manager, printed for signature, and closed when the signed
 * copy is uploaded. Pure helpers live here so the editor, the PDF builder,
 * both APIs and the tests agree on one shape.
 */
import {
  normalizeOrderCategory,
  PHYSICIAN_ORDER_CATEGORIES,
  type PhysicianOrderCategory,
  type PhysicianOrderLine,
} from "./documents";

export type OrderRequestStatus = "draft" | "awaiting_signature" | "signed" | "void";

export const ORDER_REQUEST_STATUS_LABELS: Record<OrderRequestStatus, string> = {
  draft: "Draft",
  awaiting_signature: "Awaiting physician signature",
  signed: "Signed",
  void: "Voided",
};

export interface LetterPhysician {
  name: string;
  practice: string;
  address: string;
  phone: string;
  fax: string;
}

export interface LetterText {
  /** Opening paragraph. `{individual}` and `{physician}` are filled in. */
  intro: string;
  /** Closing paragraph above the physician's signature lines. */
  closing: string;
  senderName: string;
  senderTitle: string;
  /** Free lines under the sender (agency, address, phone, fax). */
  senderContact: string;
  /** Print Approved / Not approved boxes beside each order. */
  approvalBoxes: boolean;
}

export interface LetterItem {
  category: PhysicianOrderCategory;
  description: string;
  quantity?: string | null;
  frequency?: string | null;
  /** The standing order this line came from, when it came from one. */
  orderId?: string | null;
}

export interface PhysicianOrderRequest {
  id: string;
  agencyId: string;
  individualId: string;
  status: OrderRequestStatus;
  physician: LetterPhysician;
  letter: LetterText;
  items: LetterItem[];
  printedAt: string | null;
  signedOn: string | null;
  signedFileId: string | null;
  signedByPhysician: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A printed letter still waiting on the physician (Audit Me). */
export interface OpenPhysicianOrderLetter {
  id: string;
  individualId: string;
  /** Agency (Central) date the letter was printed. */
  printedOn: string;
  /** printedOn + the agency's follow-up setting. */
  followUpOn: string;
}

export interface SaveOrderRequestInput {
  requestId: string | null;
  individualId: string;
  physician: LetterPhysician;
  letter: LetterText;
  items: LetterItem[];
}

export const DEFAULT_INTRO =
  "I am sending this request on behalf of {individual}. To support their care, they require the following orders to be renewed:";
export const DEFAULT_CLOSING =
  "If you agree to these orders for {individual}, please sign and date below. Thank you.";

export function emptyPhysician(): LetterPhysician {
  return { name: "", practice: "", address: "", phone: "", fax: "" };
}

export function defaultLetterText(sender: { name: string; title: string; agencyName: string }): LetterText {
  return {
    intro: DEFAULT_INTRO,
    closing: DEFAULT_CLOSING,
    senderName: sender.name,
    senderTitle: sender.title,
    senderContact: sender.agencyName,
    approvalBoxes: true,
  };
}

/** Fill `{individual}` / `{physician}` placeholders. */
export function fillLetterText(
  text: string,
  values: { individual: string; physician: string },
): string {
  return text
    .replaceAll("{individual}", values.individual)
    .replaceAll("{physician}", values.physician || "Doctor");
}

/** Active standing orders -> letter lines, in letter order. */
export function itemsFromOrders(orders: PhysicianOrderLine[]): LetterItem[] {
  return groupLetterItems(
    orders
      .filter((o) => o.status === "active")
      .map((o) => ({
        category: o.category,
        description: o.description,
        quantity: o.quantity,
        frequency: o.frequency,
        orderId: o.id,
      })),
  ).flatMap((g) => g.items);
}

/** Lines grouped by category in letter order; blank lines dropped. */
export function groupLetterItems(
  items: LetterItem[],
): { category: PhysicianOrderCategory; items: LetterItem[] }[] {
  const clean = items
    .map((item) => ({ ...item, description: item.description.trim() }))
    .filter((item) => item.description);
  return PHYSICIAN_ORDER_CATEGORIES.map((category) => ({
    category,
    items: clean.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0);
}

/** "Hoyer lift and slings — 2 · Daily" */
export function letterItemLine(item: LetterItem): string {
  const extra = [item.quantity?.trim(), item.frequency?.trim()].filter(Boolean).join(" · ");
  return extra ? `${item.description} — ${extra}` : item.description;
}

/** Physician display name with the usual honorific when missing. */
export function physicianSalutation(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Doctor";
  if (/^(dr\.?|doctor)\s/i.test(trimmed)) return trimmed;
  // "Jordan Lee, MD" already carries the credential.
  if (/,?\s*(md|do|np|pa(-c)?|aprn|fnp)\.?$/i.test(trimmed)) return trimmed;
  return `Dr. ${trimmed}`;
}

/** Picks a likely physician from the profile's provider contacts. */
export function pickPhysicianContact<T extends { role: string }>(contacts: T[]): T | null {
  return (
    contacts.find((c) => /physician|pcp|primary care|doctor|\bmd\b|\bdo\b/i.test(c.role)) ?? null
  );
}

/** The letter shown on the renewal card: the open one, else the latest. */
export function currentRequest(requests: PhysicianOrderRequest[]): PhysicianOrderRequest | null {
  const open = requests.find((r) => r.status === "draft" || r.status === "awaiting_signature");
  if (open) return open;
  const latest = [...requests]
    .filter((r) => r.status === "signed")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest ?? null;
}

/* ------------------------- row mapping (hosted) ------------------------- */

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function mapLetterPhysician(raw: unknown): LetterPhysician {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { name: str(r.name), practice: str(r.practice), address: str(r.address), phone: str(r.phone), fax: str(r.fax) };
}

export function mapLetterText(raw: unknown): LetterText {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    intro: str(r.intro) || DEFAULT_INTRO,
    closing: str(r.closing) || DEFAULT_CLOSING,
    senderName: str(r.senderName),
    senderTitle: str(r.senderTitle),
    senderContact: str(r.senderContact),
    approvalBoxes: r.approvalBoxes !== false,
  };
}

export function mapLetterItems(raw: unknown): LetterItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      category: normalizeOrderCategory(r.category),
      description: str(r.description),
      quantity: str(r.quantity) || null,
      frequency: str(r.frequency) || null,
      orderId: str(r.order_id ?? r.orderId) || null,
    }))
    .filter((item) => item.description.trim());
}

/** Letter lines -> the jsonb the RPC stores (snake_case order_id). */
export function itemsToRow(items: LetterItem[]): Record<string, unknown>[] {
  return items
    .filter((item) => item.description.trim())
    .map((item) => ({
      category: item.category,
      description: item.description.trim(),
      quantity: item.quantity?.trim() || null,
      frequency: item.frequency?.trim() || null,
      order_id: item.orderId ?? null,
    }));
}

export function mapOrderRequest(row: Record<string, unknown>): PhysicianOrderRequest {
  const status = row.status;
  return {
    id: String(row.id),
    agencyId: String(row.agency_id),
    individualId: String(row.individual_id),
    status:
      status === "awaiting_signature" || status === "signed" || status === "void" ? status : "draft",
    physician: mapLetterPhysician(row.physician),
    letter: mapLetterText(row.letter),
    items: mapLetterItems(row.items),
    printedAt: typeof row.printed_at === "string" ? row.printed_at : null,
    signedOn: typeof row.signed_on === "string" ? row.signed_on : null,
    signedFileId: typeof row.signed_file_id === "string" ? row.signed_file_id : null,
    signedByPhysician: typeof row.signed_by_physician === "string" ? row.signed_by_physician : null,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}
