/**
 * The care team's menu groups (#53). Each page sits in one group; `pageVisible`
 * still decides who sees it, and a group with no visible page is not shown.
 * The operator has two short groups of its own (operatorNav.ts).
 */
export const NAV_GROUPS = [
  {
    title: "Programs",
    pages: [
      "Overview", "Dashboard", "Scheduling", "Sites & programs",
      "Individuals", "Intake", "Appointments", "Consents",
    ],
  },
  {
    title: "Care",
    pages: [
      "Training", "Delegations", "Certificates", "Weekly checklist",
      "Checklist assignments", "Supply forecast", "Controlled counts",
      "Medication orders", "Mileage",
    ],
  },
  {
    title: "Compliance",
    pages: [
      "Requirements", "Documents", "Document upload", "Review queue",
      "Extraction review", "Audit center", "Audit Me", "QA Review",
      "Report Library", "Acknowledgments", "Activity log",
    ],
  },
  { title: "Admin", pages: ["Staff", "Roles & access", "AI settings"] },
  { title: "Employee hub", pages: ["Employee Hub", "Messages", "Recognition"] },
] as const;

/** Everything starts open except Admin, which opens for the people whose job it is. */
export function navGroupStartsOpen(title: string, session: { roleKey: string }): boolean {
  return title !== "Admin" || ["administrator", "compliance_admin", "hr"].includes(session.roleKey);
}

/** What this person last picked, in this browser tab. People can share a tab. */
const storageKey = (userId: string) => `complyrer.navGroups.${userId}`;

function picks(userId: string): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey(userId)) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readNavGroupOpen(userId: string, title: string, startsOpen: boolean): boolean {
  const pick = picks(userId)[title];
  return typeof pick === "boolean" ? pick : startsOpen;
}

export function writeNavGroupOpen(userId: string, title: string, open: boolean): void {
  try {
    sessionStorage.setItem(storageKey(userId), JSON.stringify({ ...picks(userId), [title]: open }));
  } catch {
    // Storage unavailable: the group still opens and closes on this page.
  }
}
