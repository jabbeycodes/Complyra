import { certificateExpiredPayload, certificateExpiringPayload } from "../features/notifications/notify";
import { daysRemaining } from "./certificates";
import { reminderBand } from "./rules";

export interface CertificateReminderFact {
  userId: string;
  certificateId: string;
  certName: string;
  expiresOn: string;
}

export function certificateReminder(agencyId: string, certificate: CertificateReminderFact, thresholds: number[], today?: string) {
  const remaining = daysRemaining(certificate.expiresOn, today);
  const input = { ...certificate, agencyId };
  if (remaining < 0) return certificateExpiredPayload(input);
  const band = reminderBand(remaining, thresholds);
  if (band === null) return null;
  return certificateExpiringPayload({ ...input, daysRemaining: remaining, band });
}

export function latestCertificateReminders(
  agencyId: string, certificates: CertificateReminderFact[], thresholds: number[], today: string,
) {
  const latest = new Map<string, CertificateReminderFact>();
  for (const cert of certificates) {
    const key = `${cert.userId}:${cert.certName.trim().toLowerCase()}`;
    const prior = latest.get(key);
    if (!prior || cert.expiresOn > prior.expiresOn ||
      (cert.expiresOn === prior.expiresOn && cert.certificateId > prior.certificateId)) {
      latest.set(key, cert);
    }
  }
  return [...latest.values()].flatMap((cert) => {
    const reminder = certificateReminder(agencyId, cert, thresholds, today);
    return reminder ? [reminder] : [];
  });
}
