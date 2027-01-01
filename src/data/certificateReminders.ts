import { dedupeKeyFor, type NotificationPayload } from "../features/notifications/notify";
import { daysRemaining } from "./certificates";
import { reminderBand } from "./rules";

/**
 * Certificate expiry reminders: who hears about a certificate, and when.
 *
 * The closed-app sweep (sweep-operating-reminders) calls
 * latestCertificateReminders() for every agency on each run. Each certificate
 * produces, at the configured lead times (expirations.certification_reminder_days,
 * default 60/30/7) and once more when it has expired:
 *   - one notice to the person who holds it, and
 *   - one notice to each of the agency's HR and Administrator seats
 *     (role-addressed, like medication-order reminders).
 *
 * Every notice carries a dedupe key built from the certificate, its expiry
 * date and the lead time, and the notifications table keeps (agency_id,
 * dedupe_key) unique. So a reminder goes out once per certificate per lead
 * time, however often the sweep runs. A renewed date starts a new cycle.
 * The holder's keys keep the format that shipped first, so reminders already
 * delivered are never sent again.
 */

/** Seats that look after certificates for the whole agency. */
export const CERTIFICATE_STAFF_ROLES = ["hr", "administrator"] as const;

export interface CertificateReminderFact {
  userId: string;
  certificateId: string;
  certName: string;
  expiresOn: string;
  /** The holder's name, for the HR and Administrator notices. */
  holderName?: string;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-12-31" → "December 31, 2026". Calendar date only, no time zone. */
export function longDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : isoDate;
}

function possessive(name: string): string {
  const trimmed = name.trim();
  return trimmed ? `${trimmed}'s` : "A staff member's";
}

type Stage = { expired: true; band: null } | { expired: false; band: number };

function stageFor(cert: CertificateReminderFact, thresholds: number[], today?: string): Stage | null {
  const remaining = daysRemaining(cert.expiresOn, today);
  if (remaining < 0) return { expired: true, band: null };
  const band = reminderBand(remaining, thresholds);
  return band === null ? null : { expired: false, band };
}

function payloadFor(
  agencyId: string,
  cert: CertificateReminderFact,
  stage: Stage,
  recipient: { userId: string } | { roleKey: string },
): NotificationPayload {
  const type = stage.expired ? "certificate.expired" : "certificate.expiring";
  const expiresOn = cert.expiresOn.slice(0, 10);
  const date = longDate(expiresOn);
  const name = cert.certName.trim();
  const toHolder = "userId" in recipient;
  const body = toHolder
    ? stage.expired
      ? `Your ${name} expired on ${date}. Upload a renewed copy so you are cleared to work again.`
      : `Your ${name} expires on ${date}. Upload the renewed copy before then so you stay cleared to work.`
    : stage.expired
      ? `${possessive(cert.holderName ?? "")} ${name} expired on ${date}. A renewed copy needs to be on file before they are cleared to work again.`
      : `${possessive(cert.holderName ?? "")} ${name} expires on ${date}. Make sure the renewed copy is on file before then.`;
  // Holder keys: certificate.expiring:<id>:<date>:<band> (unchanged).
  // Seat keys:   certificate.expiring:<role>:<id>:<date>:<band>.
  const cycle: Array<string | number> = stage.expired ? [expiresOn] : [expiresOn, stage.band];
  const dedupeKey = toHolder
    ? dedupeKeyFor(type, cert.certificateId, ...cycle)
    : dedupeKeyFor(type, recipient.roleKey, cert.certificateId, ...cycle);
  return {
    agencyId,
    userId: toHolder ? recipient.userId : null,
    roleKey: toHolder ? null : recipient.roleKey,
    type,
    title: stage.expired ? "Certificate expired" : "Certificate expiring",
    body,
    deepLink: `/certificates/${cert.certificateId}`,
    entityType: "certificate",
    entityId: cert.certificateId,
    dedupeKey,
  };
}

/** The holder's own reminder for today, or null when no lead time applies. */
export function certificateReminder(
  agencyId: string, certificate: CertificateReminderFact, thresholds: number[], today?: string,
): NotificationPayload | null {
  const stage = stageFor(certificate, thresholds, today);
  return stage ? payloadFor(agencyId, certificate, stage, { userId: certificate.userId }) : null;
}

/** Holder plus HR and Administrator notices for one certificate today. */
export function certificateReminderNotices(
  agencyId: string, certificate: CertificateReminderFact, thresholds: number[], today?: string,
): NotificationPayload[] {
  const stage = stageFor(certificate, thresholds, today);
  if (!stage) return [];
  return [
    payloadFor(agencyId, certificate, stage, { userId: certificate.userId }),
    ...CERTIFICATE_STAFF_ROLES.map((roleKey) => payloadFor(agencyId, certificate, stage, { roleKey })),
  ];
}

/**
 * Reminders for an agency's certificates. Only the newest certificate of each
 * name per person counts, so a renewal on file silences the old one.
 */
export function latestCertificateReminders(
  agencyId: string, certificates: CertificateReminderFact[], thresholds: number[], today: string,
): NotificationPayload[] {
  const latest = new Map<string, CertificateReminderFact>();
  for (const cert of certificates) {
    const key = `${cert.userId}:${cert.certName.trim().toLowerCase()}`;
    const prior = latest.get(key);
    if (!prior || cert.expiresOn > prior.expiresOn ||
      (cert.expiresOn === prior.expiresOn && cert.certificateId > prior.certificateId)) {
      latest.set(key, cert);
    }
  }
  return [...latest.values()].flatMap((cert) => certificateReminderNotices(agencyId, cert, thresholds, today));
}
