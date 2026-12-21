/**
 * T572 / T598: document records as people read them — whose document it
 * is, when it was uploaded, when it takes effect — and the chart's own
 * Documents region (this Individual's records and private signing links).
 */
import type { Plan } from "../../domain";
import type { ConsentPacket } from "../../data/consentPackets";
import { packetStatus } from "../../data/consentPackets";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** "Dec 6, 2026", or "Not recorded" for a missing or unreadable date (never a bare dash). */
export function documentDateLabel(value: string | null | undefined): string {
  if (!value || !ISO_DATE.test(value)) return "Not recorded";
  const at = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(at.getTime())) return "Not recorded";
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/**
 * This Individual's document records, newest first. Matches the record's
 * individual id when it carries one; otherwise (older local rows) the name.
 */
export function plansForIndividual(plans: readonly Plan[], individualId: string, name: string): Plan[] {
  return plans
    .filter((plan) => (plan.individualId ? plan.individualId === individualId : plan.person === name))
    .sort((a, b) => (b.uploadedAt ?? b.effective ?? "").localeCompare(a.uploadedAt ?? a.effective ?? ""));
}

export type SigningLinkState = "not_sent" | "sent" | "opened" | "expired" | "signed";

export const signingLinkLabels: Record<SigningLinkState, string> = {
  not_sent: "Ready, link not sent yet",
  sent: "Link sent, not opened yet",
  opened: "Opened, not signed yet",
  expired: "Link expired, send a new one",
  signed: "Signed",
};

/** Where a consent packet's private signing link stands (the D37 route). */
export function signingLinkState(packet: ConsentPacket, now = new Date()): SigningLinkState | null {
  if (packet.status === "signed" || packet.status === "filed") return "signed";
  if (packet.status === "draft") return null;
  if (packet.status === "generated") return "not_sent";
  if (packetStatus(packet, now) === "expired") return "expired";
  return packet.openedAt ? "opened" : "sent";
}
