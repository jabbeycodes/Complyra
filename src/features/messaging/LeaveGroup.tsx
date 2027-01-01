import { LogOut } from "lucide-react";
import { confirmDialog } from "../../components/ConfirmDialog";

/**
 * T839 — leave a group from its conversation, on the desktop page and the
 * phone (each passes its own button class). It asks first, because the person
 * cannot undo it: only someone still in the group can add them back.
 */
export default function LeaveGroup({
  busy,
  onLeave,
  buttonClass,
}: {
  busy: boolean;
  onLeave: () => void;
  buttonClass: string;
}) {
  async function ask() {
    const confirmed = await confirmDialog({
      title: "Leave this group?",
      body: "You will stop getting its messages, and you will no longer be able to read this conversation.",
      points: [
        "The group keeps the messages, including yours.",
        "A note in the conversation says that you left.",
        "To come back, ask someone in the group to add you.",
      ],
      confirmLabel: "Leave group",
      cancelLabel: "Stay in group",
    });
    if (confirmed) onLeave();
  }
  return (
    <button type="button" className={buttonClass} disabled={busy} onClick={() => void ask()}>
      <LogOut size={16} aria-hidden="true" /> Leave group
    </button>
  );
}
