/**
 * T572 / T598: document records as people read them — whose document it
 * is, when it was uploaded, when it takes effect — and the chart's own
 * Documents region (this Individual's records and private signing links).
 */
import type { Plan } from "../../domain";
import type { ConsentPacket } from "../../data/consentPackets";
import { packetStatus } from "../../data/consentPackets";
import { DUE_SOON_DAYS } from "../../data/hr";
import { addCalendarDays } from "../../data/appointments";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** "Dec 6, 2026", or "Not recorded" for a missing or unreadable date (never a bare dash). */
export function documentDateLabel(value: string | null | undefined): string {
  if (!value || !ISO_DATE.test(value)) return "Not recorded";
  const at = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(at.getTime())) return "Not recorded";
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** T785: "Expires Jun 30, 2027", flagged when it is close or past. An archived version is history, so it is never flagged. */
export function expiryNote(
  plan: Pick<Plan, "expires" | "status">,
  today: string,
): { text: string; tone: "none" | "soon" | "expired" } | null {
  if (!plan.expires) return null;
  const past = plan.expires < today;
  const soon = !past && plan.expires <= addCalendarDays(today, DUE_SOON_DAYS);
  const flagged = plan.status !== "Archived";
  return {
    text: `${past ? "Expired" : "Expires"} ${documentDateLabel(plan.expires)}${soon && flagged ? " (soon)" : ""}`,
    tone: !flagged ? "none" : past ? "expired" : soon ? "soon" : "none",
  };
}

/** T785: the Documents search. Every word typed must be found in the name, the person, or the expiry. */
export function documentMatches(plan: Plan, query: string, today: string): boolean {
  const note = expiryNote(plan, today);
  const expiry = note && plan.expires
    ? [
        note.text, plan.expires, "expiry expiration date",
        note.tone === "soon" ? "expiring" : "",
        new Date(`${plan.expires}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      ].join(" ")
    : "";
  const words = `${plan.name} ${plan.person} ${expiry}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => words.includes(word));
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

/** Every version of this document, newest first. Two people can hold documents with the same title. */
export function versionsOf(plans: readonly Plan[], plan: Plan): Plan[] {
  return plans
    .filter((row) => row.name === plan.name
      && (plan.individualId && row.individualId ? row.individualId === plan.individualId : row.person === plan.person))
    .sort((a, b) => b.effective.localeCompare(a.effective));
}

/**
 * T675 QA: a PCSP is titled with the person's name when it is filed
 * ("Name · PCSP"). When the legal name is corrected later the title keeps
 * the earlier name, so it reads as someone else's document. Returns that
 * earlier name, or null. The title itself is left as filed.
 */
export function earlierNameInTitle(plan: Pick<Plan, "name" | "person">): string | null {
  const filedAs = /^(.+?) · PCSP(?: \d{4})?$/.exec(plan.name)?.[1].trim();
  return filedAs && filedAs.toLowerCase() !== plan.person.trim().toLowerCase() ? filedAs : null;
}

/** The name a document is downloaded under: its title and version. */
export function documentFileName(plan: Pick<Plan, "name" | "version">): string {
  return `${`${plan.name} ${plan.version}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim()}.pdf`;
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
