/**
 * Rules whose saved value is not fully used by the live app yet. Shown beside
 * the rule so nobody sets one expecting it to act. Remove an entry in the
 * change that connects it.
 */
const NO_LEDGER = "Saved, but not applied yet: the live app does not keep a running points balance.";

export const RULE_EFFECT_NOTES: Record<string, string> = {
  "accountability.points_per_late_item": "Shown in late notices only. The live app does not keep a running points balance yet.",
  "accountability.writeup_threshold": NO_LEDGER,
  "accountability.warning_levels": NO_LEDGER,
  "accountability.reset_after_writeup": NO_LEDGER,
  "accountability.dispute_window_days": "Saved, but not applied yet: it appears in late notices, and there is no dispute form.",
  "expirations.certification_reminder_days": "Only the longest time is used today, to list certifications as expiring.",
};
