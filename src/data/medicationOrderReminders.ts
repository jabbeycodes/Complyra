import { daysUntilReview } from "./medicationOrders";
import { houseManagerRecipientIds, type ReminderMembership } from "./operatingReminders";
import { reminderBand } from "./rules";
import type { MedicationOrder } from "./types";

export function medicationOrderReminders(
  order: Pick<MedicationOrder, "id" | "status" | "agencyId" | "medicationName" | "endReviewDate">,
  person: { name: string; siteId: string | null },
  memberships: ReminderMembership[],
  today: string,
  thresholds: number[],
) {
  if (order.status !== "active" || !order.endReviewDate) return [];
  const remaining = daysUntilReview(order, today)!;
  const band = reminderBand(remaining, thresholds);
  if (remaining >= 0 && band === null) return [];

  const expired = remaining < 0;
  const type = expired ? "med.order_expired" : "med.order_expiring";
  const title = expired ? "Medication order expired" : "Medication order expiring";
  const phrase = expired ? "has passed its review date" : "is approaching its review date";
  const cycle = band === null ? order.endReviewDate : `${order.endReviewDate}:${band}`;
  const body = `${order.medicationName} for ${person.name} ${phrase} (${order.endReviewDate}). Review or renew the order.`;
  const common = {
    agencyId: order.agencyId, type, title, body, deepLink: "/medication-orders",
    entityType: "medication_order", entityId: order.id,
  } as const;
  const staff = ["nurse", "program_manager"].map((roleKey) => ({
    ...common, roleKey, userId: null,
    dedupeKey: `${type}:${roleKey}:${order.id}:${cycle}`,
  }));
  const houseManagers = person.siteId ? houseManagerRecipientIds(memberships, person.siteId, today) : [];
  return [...staff, ...houseManagers.map((userId) => ({
    ...common, userId, roleKey: null,
    dedupeKey: `${type}:house_manager:${userId}:${order.id}:${cycle}`,
  }))];
}
