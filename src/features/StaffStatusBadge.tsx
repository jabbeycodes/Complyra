import { CalendarX2, CircleCheck, Hourglass, UserX } from "lucide-react";
import { STAFF_STATUS_LABEL, type StaffAccountStatus } from "../data/staffDeactivation";

const LOOK = {
  active: { icon: CircleCheck, tone: "active" },
  not_started: { icon: Hourglass, tone: "due-soon" },
  ended: { icon: CalendarX2, tone: "archived" },
  deactivated: { icon: UserX, tone: "expired" },
} as const;

/** T664: account status as an icon and words. */
export default function StaffStatusBadge({ status }: { status: StaffAccountStatus }) {
  const { icon: Icon, tone } = LOOK[status];
  return (
    <span className={`badge staff-status ${tone}`}>
      <Icon size={14} aria-hidden="true" /> {STAFF_STATUS_LABEL[status]}
    </span>
  );
}
