/**
 * Rules whose saved value is not fully used by the live app yet. Shown beside
 * the rule so nobody sets one expecting it to act. Remove an entry in the
 * change that connects it.
 */
export const RULE_EFFECT_NOTES: Record<string, string> = {
  "expirations.certification_reminder_days": "Only the longest time is used today, to list certifications as expiring.",
};
