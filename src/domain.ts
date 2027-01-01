export type Status =
  | "Compliant"
  | "Due soon"
  | "Overdue"
  | "Expired"
  | "Upcoming"
  | "Pending review";
export type Category =
  | "PCSP acknowledgments"
  | "Nursing delegations"
  | "Equipment checks"
  | "Behavior plan training"
  | "Emergency drills"
  | "Required forms"
  // Scored consent items (features/overview/consentCompliance.ts) carry
  // this category. It is deliberately NOT added to the `categories`
  // list below: that list drives requirement-category pages, and a
  // "Consents" page already exists (the register) — the scored items
  // live only inside compliance-score pools, never in requirement lists.
  | "Consents";
export interface Requirement {
  id: string;
  title: string;
  person: string;
  /** The Individual it belongs to (null / absent = site-wide). */
  individualId?: string | null;
  site: string;
  category: Category;
  owner: string;
  /** The staff member responsible, by ID (null = unassigned). Names can be shared. */
  ownerUserId?: string | null;
  role: string;
  due: string;
  status: Status;
  source: string;
  page: number;
  frequency: string;
  evidence: string;
  completedAt?: string;
}
export interface Activity {
  id: string;
  text: string;
  detail: string;
  time: string;
  kind: "complete" | "document" | "review" | "alert";
}
export interface Plan {
  id: string;
  name: string;
  person: string;
  site: string;
  version: string;
  effective: string;
  status: "Active" | "Pending review" | "Archived";
  pages: number;
  /** T572/T598: the Individual the document belongs to (id), for the chart and the list. */
  individualId?: string;
  /** T572: when this version was uploaded (ISO), when the record knows it. */
  uploadedAt?: string | null;
  /** T675: whether the original file is stored with this version (some older records hold details only). */
  hasFile?: boolean;
  /** T785: what the document was filed as. */
  kind?: import("./data/types").DocumentKind;
  /** T785: when it expires (ISO day), and whether that is its own date or the chart's plan end date. */
  expires?: string | null;
  expiresFrom?: "document" | "chart";
}
export const DEMO_DATE = "2026-09-11";
export const categories: Category[] = [
  "PCSP acknowledgments",
  "Nursing delegations",
  "Equipment checks",
  "Behavior plan training",
  "Emergency drills",
  "Required forms",
];
export const sites = [
  {
    name: "Cedar House",
    address: "418 Cedar Court",
    manager: "Sarah Mitchell",
    initials: "SM",
    color: "purple",
    program: "Residential services",
  },
  {
    name: "Willow House",
    address: "920 Willow Lane",
    manager: "James Wilson",
    initials: "JW",
    color: "green",
    program: "Residential services",
  },
];
export const individuals = [
  {
    id: "IND-001",
    name: "Ellis Hart",
    site: "Cedar House",
    initials: "EH",
    color: "purple",
    manager: "Sarah Mitchell",
  },
  {
    id: "IND-002",
    name: "Morgan Pruitt",
    site: "Cedar House",
    initials: "MP",
    color: "green",
    manager: "Sarah Mitchell",
  },
  {
    id: "IND-003",
    name: "Reese Lang",
    site: "Willow House",
    initials: "RL",
    color: "peach",
    manager: "James Wilson",
  },
  {
    id: "IND-004",
    name: "Harper Soto",
    site: "Willow House",
    initials: "HS",
    color: "blue",
    manager: "James Wilson",
  },
];
export const staff = [
  { name: "Sarah Mitchell", role: "House Manager", site: "Cedar House" },
  { name: "James Wilson", role: "House Manager", site: "Willow House" },
  { name: "Alex Morgan", role: "DSP", site: "Cedar House" },
  { name: "Taylor Reed", role: "DSP", site: "Cedar House" },
  { name: "Jordan Lee", role: "DSP", site: "Willow House" },
  { name: "Casey Adams", role: "DSP", site: "Willow House" },
  { name: "Cameron Price", role: "Nurse", site: "Cedar House" },
];
const base = { role: "DSP", frequency: "On plan update", evidence: "" };
const open: Requirement[] = [
  {
    ...base,
    id: "REQ-121",
    title: "Acknowledge updated PCSP",
    person: "Ellis Hart",
    site: "Cedar House",
    category: "PCSP acknowledgments",
    owner: "Alex Morgan",
    due: "2026-09-08",
    status: "Overdue",
    source: "Ellis Hart · PCSP 2026 · v2",
    page: 12,
  },
  {
    ...base,
    id: "REQ-122",
    title: "Renew medication delegation",
    person: "Morgan Pruitt",
    site: "Cedar House",
    category: "Nursing delegations",
    owner: "Taylor Reed",
    due: "2026-09-09",
    status: "Expired",
    source: "Morgan Pruitt · Medication delegation · v1",
    page: 3,
    frequency: "Annually",
  },
  {
    ...base,
    id: "REQ-123",
    title: "Record September emergency drill",
    person: "Site-wide",
    site: "Cedar House",
    category: "Emergency drills",
    owner: "Sarah Mitchell",
    role: "House Manager",
    due: "2026-09-10",
    status: "Overdue",
    source: "Emergency preparedness policy · v3",
    page: 8,
    frequency: "Monthly",
  },
  {
    ...base,
    id: "REQ-124",
    title: "Complete adaptive equipment check",
    person: "Harper Soto",
    site: "Willow House",
    category: "Equipment checks",
    owner: "Casey Adams",
    due: "2026-09-14",
    status: "Due soon",
    source: "Harper Soto · PCSP 2026 · v1",
    page: 14,
    frequency: "Monthly",
  },
  {
    ...base,
    id: "REQ-125",
    title: "Renew enteral feeding delegation",
    person: "Reese Lang",
    site: "Willow House",
    category: "Nursing delegations",
    owner: "Jordan Lee",
    due: "2026-09-17",
    status: "Due soon",
    source: "Reese Lang · Nursing plan · v1",
    page: 6,
    frequency: "Annually",
  },
  {
    ...base,
    id: "REQ-126",
    title: "Acknowledge specialized diet plan",
    person: "Reese Lang",
    site: "Willow House",
    category: "PCSP acknowledgments",
    owner: "Jordan Lee",
    due: "2026-09-16",
    status: "Due soon",
    source: "Reese Lang · PCSP 2026 · v1",
    page: 9,
  },
  {
    ...base,
    id: "REQ-129",
    title: "Review updated supervision requirement",
    person: "Ellis Hart",
    site: "Cedar House",
    category: "PCSP acknowledgments",
    owner: "Sarah Mitchell",
    role: "House Manager",
    due: "2026-09-15",
    status: "Pending review",
    source: "Ellis Hart · PCSP 2026 · v3 draft",
    page: 12,
  },
  {
    ...base,
    id: "REQ-130",
    title: "Review revised behavior support training",
    person: "Harper Soto",
    site: "Willow House",
    category: "Behavior plan training",
    owner: "James Wilson",
    role: "House Manager",
    due: "2026-09-16",
    status: "Pending review",
    source: "Harper Soto · Behavior support plan · v2 draft",
    page: 5,
  },
];
/**
 * Curated demo requirements: every title is unique across the seed so lists,
 * exports, and the demo tour never show the same row repeated per person.
 * (The eight `open` items above carry the overdue/due-soon/review variety;
 * these are the completed backbone.)
 */
const completedSeed: Array<{
  id: string;
  title: string;
  person: string;
  site: string;
  category: Category;
  owner: string;
  due: string;
  source: string;
  page: number;
}> = [
  // Cedar House — Ellis Hart
  { id: "REQ-001", title: "Acknowledge PCSP 2026 annual update", person: "Ellis Hart", site: "Cedar House", category: "PCSP acknowledgments", owner: "Alex Morgan", due: "2026-09-08", source: "Ellis Hart · PCSP 2026 · v2", page: 4 },
  { id: "REQ-002", title: "Complete seizure protocol delegation", person: "Ellis Hart", site: "Cedar House", category: "Nursing delegations", owner: "Taylor Reed", due: "2026-08-22", source: "Ellis Hart · PCSP 2026 · v2", page: 9 },
  { id: "REQ-003", title: "Verify wheelchair and adaptive equipment", person: "Ellis Hart", site: "Cedar House", category: "Equipment checks", owner: "Alex Morgan", due: "2026-09-01", source: "Ellis Hart · PCSP 2026 · v2", page: 14 },
  { id: "REQ-004", title: "Record August emergency drill", person: "Ellis Hart", site: "Cedar House", category: "Emergency drills", owner: "Taylor Reed", due: "2026-08-30", source: "Ellis Hart · PCSP 2026 · v2", page: 6 },
  // Cedar House — Morgan Pruitt
  { id: "REQ-005", title: "Complete diabetes care delegation", person: "Morgan Pruitt", site: "Cedar House", category: "Nursing delegations", owner: "Alex Morgan", due: "2026-08-15", source: "Morgan Pruitt · PCSP 2026 · v1", page: 7 },
  { id: "REQ-006", title: "File August blood sugar logs", person: "Morgan Pruitt", site: "Cedar House", category: "Required forms", owner: "Taylor Reed", due: "2026-09-02", source: "Morgan Pruitt · PCSP 2026 · v1", page: 11 },
  { id: "REQ-007", title: "Record August fire drill", person: "Morgan Pruitt", site: "Cedar House", category: "Emergency drills", owner: "Alex Morgan", due: "2026-08-30", source: "Morgan Pruitt · PCSP 2026 · v1", page: 6 },
  { id: "REQ-008", title: "Acknowledge medication schedule update", person: "Morgan Pruitt", site: "Cedar House", category: "PCSP acknowledgments", owner: "Taylor Reed", due: "2026-09-05", source: "Morgan Pruitt · PCSP 2026 · v1", page: 5 },
  // Willow House — Reese Lang
  { id: "REQ-009", title: "Complete enteral feeding delegation", person: "Reese Lang", site: "Willow House", category: "Nursing delegations", owner: "Jordan Lee", due: "2026-08-18", source: "Reese Lang · PCSP 2026 · v1", page: 8 },
  { id: "REQ-010", title: "Verify feeding pump equipment", person: "Reese Lang", site: "Willow House", category: "Equipment checks", owner: "Casey Adams", due: "2026-09-03", source: "Reese Lang · PCSP 2026 · v1", page: 12 },
  { id: "REQ-011", title: "Acknowledge dietitian consult notes", person: "Reese Lang", site: "Willow House", category: "PCSP acknowledgments", owner: "Jordan Lee", due: "2026-08-27", source: "Reese Lang · PCSP 2026 · v1", page: 10 },
  { id: "REQ-012", title: "Record August tornado drill", person: "Reese Lang", site: "Willow House", category: "Emergency drills", owner: "Casey Adams", due: "2026-08-30", source: "Reese Lang · PCSP 2026 · v1", page: 6 },
  // Willow House — Harper Soto
  { id: "REQ-013", title: "Complete behavior support training", person: "Harper Soto", site: "Willow House", category: "Behavior plan training", owner: "Jordan Lee", due: "2026-08-25", source: "Harper Soto · Behavior support plan · v2 draft", page: 5 },
  { id: "REQ-014", title: "Acknowledge community outing plan", person: "Harper Soto", site: "Willow House", category: "PCSP acknowledgments", owner: "Casey Adams", due: "2026-09-06", source: "Harper Soto · PCSP 2026 · v1", page: 7 },
  { id: "REQ-015", title: "Verify sensory room equipment", person: "Harper Soto", site: "Willow House", category: "Equipment checks", owner: "Jordan Lee", due: "2026-09-04", source: "Harper Soto · PCSP 2026 · v1", page: 13 },
  { id: "REQ-016", title: "File August daily service notes", person: "Harper Soto", site: "Willow House", category: "Required forms", owner: "Casey Adams", due: "2026-09-02", source: "Harper Soto · PCSP 2026 · v1", page: 15 },
];

export const seedRequirements: Requirement[] = [
  ...open,
  ...completedSeed.map((item, i) => ({
    ...base,
    id: item.id,
    title: item.title,
    person: item.person,
    site: item.site,
    category: item.category,
    owner: item.owner,
    due: item.due,
    status: "Compliant" as Status,
    source: item.source,
    page: item.page,
    evidence: `Sample signed completion record EV-${String(101 + i).padStart(3, "0")}`,
    completedAt: `${item.due}T14:30:00.000Z`,
  })),
];
export const seedPlans: Plan[] = [
  ...individuals.map((p, i) => ({
    id: `DOC-${i + 1}`,
    name: `${p.name} · PCSP 2026`,
    person: p.name,
    site: p.site,
    version: p.name === "Ellis Hart" ? "v2" : "v1",
    effective: "2026-07-01",
    status: "Active" as const,
    pages: 18 + (i % 10),
  })),
  {
    id: "DOC-25",
    name: "Ellis Hart · PCSP 2026",
    person: "Ellis Hart",
    site: "Cedar House",
    version: "v3 draft",
    effective: "2026-09-15",
    status: "Pending review",
    pages: 24,
  },
  {
    id: "DOC-26",
    name: "Harper Soto · Behavior support plan",
    person: "Harper Soto",
    site: "Willow House",
    version: "v2 draft",
    effective: "2026-09-16",
    status: "Pending review",
    pages: 12,
  },
  {
    id: "DOC-27",
    name: "Ellis Hart · PCSP 2026",
    person: "Ellis Hart",
    site: "Cedar House",
    version: "v1",
    effective: "2026-01-01",
    status: "Archived",
    pages: 22,
  },
];
export const seedActivity: Activity[] = [
  {
    id: "EV-1",
    text: "PCSP acknowledgment completed",
    detail: "Jordan Lee · Reese Lang · Willow House",
    time: "2026-09-11T14:42:00Z",
    kind: "complete",
  },
  {
    id: "EV-2",
    text: "Updated PCSP ready for review",
    detail: "Ellis Hart · Cedar House · Version 3",
    time: "2026-09-11T14:15:00Z",
    kind: "document",
  },
  {
    id: "EV-3",
    text: "Equipment check completed",
    detail: "Casey Adams · Willow House",
    time: "2026-09-11T13:48:00Z",
    kind: "complete",
  },
  {
    id: "EV-4",
    text: "Delegation renewal overdue",
    detail: "Taylor Reed · Morgan Pruitt · Cedar House",
    time: "2026-09-11T13:00:00Z",
    kind: "alert",
  },
];
/**
 * The compliance score for one pool of items. ONE pool (Phase 7
 * denominator call, 2026-12-06): every item passed in counts, pending-
 * review items included — they sit in the denominator as not yet
 * complete. That is the same pool the status-mix donut draws, so a
 * surface's "N items", its "X of N complete" and its percent always
 * describe the same records (T44). `review` reports how many of `total`
 * are waiting for review, so surfaces can say so in plain words.
 */
export function metrics(items: Requirement[]) {
  const done = items.filter((r) => r.status === "Compliant").length;
  return {
    score: items.length ? Math.round((done / items.length) * 100) : 100,
    total: items.length,
    done,
    overdue: items.filter((r) => ["Overdue", "Expired"].includes(r.status))
      .length,
    dueSoon: items.filter((r) => r.status === "Due soon").length,
    review: items.filter((r) => r.status === "Pending review").length,
  };
}

/** Count mix for Overview donut + PDF status sections. Totals include drafts. */
export function statusMix(items: Requirement[]) {
  return {
    compliant: items.filter((r) => r.status === "Compliant").length,
    dueSoon: items.filter((r) => r.status === "Due soon").length,
    overdue: items.filter((r) => ["Overdue", "Expired"].includes(r.status))
      .length,
    review: items.filter((r) => r.status === "Pending review").length,
    upcoming: items.filter((r) => r.status === "Upcoming").length,
  };
}
export function completeRequirement(
  items: Requirement[],
  id: string,
  evidence: string,
): Requirement[] {
  if (!evidence.trim()) throw new Error("A completion record is required.");
  const item = items.find((r) => r.id === id);
  if (!item) throw new Error("Requirement not found.");
  if (item.status === "Pending review")
    throw new Error("Approve this requirement before recording completion.");
  return items.map((r) =>
    r.id === id
      ? {
          ...r,
          status: "Compliant",
          evidence: evidence.trim(),
          completedAt: new Date().toISOString(),
        }
      : r,
  );
}
export function approveRequirement(
  items: Requirement[],
  id: string,
): Requirement[] {
  const item = items.find((r) => r.id === id);
  if (!item || item.status !== "Pending review")
    throw new Error("Only draft requirements can be approved.");
  const days = (Date.parse(item.due) - Date.parse(DEMO_DATE)) / 86400000;
  const status: Status =
    days < 0 ? "Overdue" : days <= 7 ? "Due soon" : "Upcoming";
  return items.map((r) => (r.id === id ? { ...r, status } : r));
}
export function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
/** Filename-safe agency slug, e.g. "Evergreen Care" -> "Evergreen-Care". */
export function agencyFileSlug(agencyName: string) {
  return agencyName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Agency-attributed download name for the audit register CSV. */
export function auditRegisterCsvName(agencyName: string) {
  return `${agencyFileSlug(agencyName)}-sample-audit-register.csv`;
}

export function exportCsv(items: Requirement[], agencyName?: string) {
  return [
    // Agency attribution rows: the register names its generating agency and
    // carries the Complyrer record mark, like every other generated document.
    ...(agencyName
      ? [
          ["Agency", agencyName],
          ["Generated by", "Complyrer — Digital record generated by Complyrer"],
        ]
      : []),
    [
      "ID",
      "Requirement",
      "Individual",
      "Site",
      "Responsible person",
      "Status",
      "Due date",
      "Source",
      "Page",
      "Evidence",
    ],
    ...items.map((r) => [
      r.id,
      r.title,
      r.person,
      r.site,
      r.owner,
      r.status,
      r.due,
      r.source,
      String(r.page),
      r.evidence,
    ]),
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}
