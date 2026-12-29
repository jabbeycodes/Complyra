/**
 * The hosted Evergreen showcase layer (fictional data only).
 *
 * `seed:evergreen` creates the tenant, but the hosted project never received
 * the medications, schedule, training, photos or annuals the browser demo
 * shows, so its screens opened empty. This module turns the same fixture into
 * hosted rows and closes the gaps the browser demo keeps on purpose (its unit
 * and e2e tests need them; `demoSeed()` is not changed).
 *
 * Pure: no I/O. scripts/seed-evergreen-showcase.ts writes the result. The app
 * never imports this file. Rows are matched to what is already on file through
 * `existing`, staff are matched by username (hosted staff ids differ from the
 * fixture's), and staff seats that are not in `users` are left untouched.
 *
 * Run it again any time within SHOWCASE_FRESH_DAYS of the first run and nothing
 * lapses. After that, records the database will not let anyone edit (active
 * medication orders, signed consents, signed training) reach their own review
 * dates, as real ones would.
 */
import { createHash } from "node:crypto";
import { PACKET_COPY_VERSION, PACKET_ITEMS, PACKET_SECTIONS, HEALTH_SCOPE } from "./consentPackets";
import { DEFAULT_BINDER_TEMPLATE } from "./newHireBinder";
import { addDaysIso, buildChecklistItems, weekOfSundayIso } from "./hmChecklist";
import { centralTodayIso, type MealSlot } from "./menuRecords";
import { blankSafetyLines, drillsForMonth, monthDueOn, type DrillType } from "./monthlyChecks";
import { addMonths, type IndividualProfile } from "./planStack";
import { RIGHTS_PACKET_COPY_VERSION } from "./rightsPackets";
import { AGENCY_ID, createEvergreenSeed } from "./seed";
import { MEAL_DUE_MINUTES } from "./shiftAccountability";
import { siteFactsFrom } from "./siteReview";
import { blankDelegationForm, blankDelegationRoster, DELEGATION_COMPETENCY_ITEMS } from "./types";
import { STARTER_POLICY_DOCUMENTS } from "./starterDocuments";
import { SELF_PACED_ATTESTATION } from "../features/training/courseCatalog";
import { builtInTemplate, renderTemplateTitle } from "../features/training/inHomeTemplate";
import { individualChecklistTopics, siteChecklistTopics } from "../features/training/topics";

export type ShowcaseRow = Record<string, unknown>;
export interface ShowcaseWrite {
  table: string;
  /** insert: keep the row on file. upsert: replace it by id. update: set the given columns by id. */
  mode: "insert" | "upsert" | "update";
  /** Columns that identify a row already on file. */
  conflict: string;
  rows: ShowcaseRow[];
}
export interface ShowcaseFile {
  bucket: string;
  path: string;
  contentType: "application/pdf" | "image/jpeg";
  /** A portrait in scripts/seed-assets/evergreen, or a one-page PDF. */
  asset?: string;
  pdf?: { title: string; lines: string[] };
}
export interface ShowcaseInput {
  now: Date;
  /** username → auth user id. Only these staff receive records. */
  users: Record<string, string>;
  /** Extra Evergreen seats (the QA tester sign-ins): their staff files are completed, but they get no shifts or courses. */
  others?: { id: string; name: string; /** The home this seat works at as a DSP, if it does. */ dspSite?: string | null }[];
  /** Rows on file, by table, with the columns in SHOWCASE_EXISTING. */
  existing: Record<string, ShowcaseRow[]>;
}

/** What the writer reads first, so a row on file is reused, never duplicated. */
export const SHOWCASE_EXISTING: Record<string, string> = {
  clinical_renewals: "id,individual_id,kind,next_due_on,file_id",
  emergency_drills: "id,site_id,month_key,drill_type",
  equipment_month_logs: "id,equipment_id,month_key",
  hm_weekly_checklists: "id,site_id,week_of,status",
  home_safety_reports: "id,site_id,month_key",
  hr_binders: "id,staff_id",
  hr_documents: "id,title",
  hr_emergency_contacts: "id,staff_id",
  hr_readiness_requirements: "id,key",
  individual_profiles: "id,individual_id",
  hr_staffing_patterns: "id,notes",
  medication_reconciliations: "id,status",
  notifications: "id,type,read_at",
  med_dose_marks: "id,medication_id,dose_date,dose_time",
  requirement_definitions: "id,status,due_on",
  shift_notes: "id,deleted_at",
  site_facts: "site_id,facts",
  site_reviews: "id,site_id",
  training_checklists: "id,individual_id,staff_user_id,items",
  training_requirements: "id,user_id,topic_id,site_id,individual_id,status",
};

export const SHOWCASE_FRESH_DAYS = 90;

/** Staff seats of the published demo. */
export const SHOWCASE_USERNAMES = [
  "sarah.mitchell", "james.wilson", "alex.morgan", "taylor.reed", "jordan.lee", "casey.adams", "cameron.price",
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A stable uuid for a readable key, so a second run finds the first run's rows. */
export function showcaseId(key: string): string {
  if (UUID.test(key)) return key;
  const hex = createHash("sha1").update(`evergreen-showcase:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The instant a Central wall-clock time names. */
export function centralInstant(date: string, time: string): string {
  const wall = Date.parse(`${date}T${time}:00.000Z`);
  for (const hours of [5, 6]) {
    const at = new Date(wall + hours * 3_600_000);
    if (centralClock(at) === `${date} ${time}`) return at.toISOString();
  }
  return new Date(wall + 6 * 3_600_000).toISOString();
}
const CENTRAL = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function centralClock(at: Date): string {
  const parts = CENTRAL.formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

/** The day note keeps the id it had before evening and overnight notes were added. */
const noteKey = (person: string, date: string, block: string) => `note:${person}:${date}${block === "day" ? "" : `:${block}`}`;
const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const CEDAR = "00000000-0000-4000-8000-000000000011";
const WILLOW = "00000000-0000-4000-8000-000000000012";
const person = (n: number) => `00000000-0000-4000-8000-000000000${n}`;
const DAY = "7a–3p";
const EVENING = "3p–11p";
const OVERNIGHT = "11p–7a";

interface PersonStory {
  id: string; key: string; name: string; siteId: string; doctor: string; practice: string; signer: string; authority: string; relationship: string;
  profile: Partial<IndividualProfile>;
  goals: string[]; protocols: [string, string][]; tasks: [string, string][]; delegation: [string, string];
  orders: [category: string, description: string, frequency: string][];
  carePlan: { title: string; need: string; goal: string; interventions: string };
}
const PLAN = { implementationStart: "2026-07-01", implementationEnd: "2027-06-30" };
const PEOPLE: PersonStory[] = [
  {
    id: person(101), key: "ellis", name: "Ellis Hart", siteId: CEDAR, doctor: "Dr. Maya Chen", practice: "Primary care", signer: "Dana Hart", authority: "Guardian", relationship: "Sibling and guardian",
    profile: {
      ...PLAN, enrolledOn: "2024-01-15", medicaidNumber: "DEMO-110245", fundingSource: "Comprehensive Waiver", behaviorSupports: "Quiet space and extra time when plans change",
      mobility: "Walks indoors; uses a wheelchair for longer distances", communication: "Speaks in short sentences; uses a picture board when tired", risks: "Seizures, choking on nuts, falls on long walks",
    },
    goals: ["Make breakfast with one prompt", "Choose and plan one community outing each week", "Use the picture board to ask for a break"],
    protocols: [["Seizure protocol", "Time the seizure, keep Ellis safe, and call 911 after five minutes."], ["Positive support plan", "Offer a quiet space and extra time when plans change."]],
    tasks: [["Daily skin check", "Look at heels, elbows and seat after wheelchair use."], ["Evening fluids record", "Record fluids offered and taken."]],
    delegation: ["Rescue medication for seizures", "Give the ordered rescue dose for a seizure over five minutes, then call the nurse."],
    orders: [["equipment", "Wheelchair for community distances", "As needed"], ["diet", "No concentrated sweets; no tree nuts", "Every meal"], ["clinical", "Seizure log reviewed by neurology", "Every 6 months"]],
    carePlan: { title: "Seizure safety and mobility", need: "Seizures and tiredness on long walks", goal: "Stay safe and active at home and in the community", interventions: "Carry the seizure plan on outings; bring the wheelchair for longer walks; record every seizure the same shift." },
  },
  {
    id: person(102), key: "morgan", name: "Morgan Pruitt", siteId: CEDAR, doctor: "Dr. Helen Cho", practice: "Primary care", signer: "Robin Pruitt", authority: "Parent", relationship: "Parent",
    profile: {
      ...PLAN, medicaidNumber: "DEMO-110312", fundingSource: "Comprehensive Waiver", specializedDiet: "Regular diet; prefers smaller portions", behaviorSupports: "Check-in after work to talk through the day",
      mobility: "Walks independently; gait belt for transfers when tired", communication: "Speaks clearly; likes written reminders", risks: "Falls when tired, traffic safety, penicillin allergy",
    },
    goals: ["Ride the bus to work with a reminder card", "Cook two dinners a week with standby help", "Save toward a weekend trip"],
    protocols: [["Fall prevention protocol", "Use the gait belt for transfers when Morgan is tired."], ["Community safety protocol", "Review the bus route and phone card before leaving."]],
    tasks: [["After-work check-in", "Ask about the day and note any concerns."], ["Bus card check", "Confirm the card and phone are packed."]],
    delegation: ["Medication administration", "Give scheduled tablets from the blister pack as ordered."],
    orders: [["equipment", "Gait belt for transfers", "As needed"], ["diet", "Regular diet", "Every meal"], ["clinical", "Mood check with primary care", "Every 3 months"]],
    carePlan: { title: "Mood and safe transfers", need: "Anxiety before work and tiredness in the evening", goal: "Work each scheduled shift and enjoy evenings at home", interventions: "Offer a check-in after work; use the gait belt when tired; call the nurse if low mood lasts two days." },
  },
  {
    id: person(103), key: "reese", name: "Reese Lang", siteId: WILLOW, doctor: "Dr. Omar Haddad", practice: "Primary care", signer: "Pat Lang", authority: "Guardian", relationship: "Guardian",
    profile: {
      ...PLAN, medicaidNumber: "DEMO-110418", fundingSource: "Comprehensive Waiver", mobility: "Walks with standby help", communication: "Uses gestures and a tablet with picture symbols", risks: "Choking, reflux, latex allergy",
    },
    goals: ["Choose music on the tablet each evening", "Join mealtimes with the household", "Greet a neighbor on the daily walk"],
    protocols: [["Mealtime and choking protocol", "Sit upright, offer small bites, and stay within reach."], ["Latex allergy protocol", "Use latex-free gloves and supplies only."]],
    tasks: [["Upright after feeding", "Keep Reese upright for 30 minutes."], ["Tube site check", "Record color and comfort at the site."]],
    delegation: ["Bolus feeding through a gastrostomy tube", "Give the ordered formula slowly, flush, and stop if Reese coughs."],
    orders: [["supply", "Enteral formula and latex-free supplies", "Monthly"], ["diet", "Texture-modified diet; no thin liquids", "Every meal"], ["clinical", "Dietitian review of formula volume", "Every 3 months"]],
    carePlan: { title: "Feeding and reflux comfort", need: "Tube feeding with a risk of reflux", goal: "Comfortable feedings with no coughing", interventions: "Give the bolus over 20 minutes; keep Reese upright; call the nurse for coughing or changes at the tube site." },
  },
  {
    id: person(104), key: "harper", name: "Harper Soto", siteId: WILLOW, doctor: "Dr. Grace Ibarra", practice: "Primary care", signer: "Harper Soto", authority: "Self", relationship: "Self",
    profile: {
      ...PLAN, medicaidNumber: "DEMO-110509", fundingSource: "Comprehensive Waiver", specializedDiet: "Lower-salt meals", behaviorSupports: "Clear daily plan on the whiteboard",
      mobility: "Walks independently; shower chair in the bathroom", communication: "Speaks English and some Spanish", risks: "Falls in wet areas, low blood pressure, sulfa allergy",
    },
    goals: ["Volunteer twice a week", "Check blood pressure with staff and read the number", "Call family on Sundays"],
    protocols: [["Blood pressure protocol", "Check before the morning dose; call the nurse if the top number is under 100."], ["Bathroom safety protocol", "Set up the shower chair and stay within hearing."]],
    tasks: [["Morning blood pressure", "Record the reading before the morning dose."], ["Shower standby", "Stay within hearing during showers."]],
    delegation: ["Blood pressure check", "Take and record the reading, and report anything outside the range."],
    orders: [["equipment", "Shower chair", "Every shower"], ["diet", "Lower-salt meals", "Every meal"], ["clinical", "Blood pressure log reviewed by primary care", "Every 3 months"]],
    carePlan: { title: "Blood pressure and safe mobility", need: "High blood pressure and falls in wet areas", goal: "Keep readings in range and shower safely", interventions: "Check blood pressure before the morning dose; set up the shower chair; report dizziness the same shift." },
  },
];

/** Meals for the two people the walkthrough fixture has none for. */
const MENUS: Record<string, Record<MealSlot, string[]>> = {
  morgan: {
    breakfast: ["Oatmeal, a banana, and milk", "Scrambled eggs, wheat toast, and juice", "Yogurt, granola, and berries"], lunch: ["Turkey sandwich, apple slices, and water", "Chicken soup, crackers, and grapes"],
    dinner: ["Baked chicken, rice, and green beans", "Spaghetti with meat sauce and salad", "Fish tacos, corn, and slaw"], snack: ["Popcorn and water", "Cheese and crackers"],
  },
  harper: {
    breakfast: ["Whole-grain cereal, berries, and milk", "Egg-white omelet and toast", "Peach slices, toast, and yogurt"], lunch: ["Low-salt vegetable soup and half a sandwich", "Grilled chicken salad and fruit"],
    dinner: ["Baked fish, brown rice, and broccoli", "Turkey meatloaf, sweet potato, and peas", "Bean chili, no added salt, and cornbread"], snack: ["Apple slices", "Unsalted nuts and water"],
  },
};

const PRESCRIBED: Record<string, { schedule: string; route?: string; reason: string; by: string }> = {
  Levetiracetam: { schedule: "Twice a day", reason: "Seizure control", by: "Dr. Priya Shah" },
  Lorazepam: { schedule: "As needed", reason: "Seizure lasting over five minutes or severe anxiety", by: "Dr. Priya Shah" },
  Oxycodone: { schedule: "Twice a day", reason: "Pain after shoulder surgery", by: "Dr. Maya Chen" },
  Sertraline: { schedule: "Daily", reason: "Mood and anxiety", by: "Dr. Helen Cho" },
  Melatonin: { schedule: "At bedtime as needed", reason: "Trouble falling asleep", by: "Dr. Helen Cho" },
  Omeprazole: { schedule: "Daily", reason: "Reflux", by: "Dr. Omar Haddad" },
  "Polyethylene glycol": { schedule: "Daily", reason: "Regularity", by: "Dr. Omar Haddad" },
  Lisinopril: { schedule: "Daily", reason: "Blood pressure", by: "Dr. Grace Ibarra" },
  "Vitamin D": { schedule: "Daily", reason: "Low vitamin D", by: "Dr. Grace Ibarra" },
};

/**
 * Healthy, not perfect (founder ruling, 2026-12-22): the agency and audit
 * scores read in the high 80s to low 90s, and people can see what a missing
 * item looks like. The app works the scores out from these records; nothing
 * here writes a score. Every gap is on purpose, and a later run closes the
 * older ones and opens new ones, as a real home's would move.
 *
 * One DSP also has one Shift note and one dose record missing (see `slip`).
 * Consents, plans, annuals and staff clearance are all in place.
 */
const LATE_REQUIREMENTS: Record<number, number> = { 736: -4, 738: -6, 807: -9 };
const IN_REVIEW_REQUIREMENTS = [709, 809];
/** The equipment behind the two late equipment checks: its newest monthly check is not on file either. */
const UNCHECKED_EQUIPMENT = [{ person: "Morgan Pruitt", name: "Gait belt" }, { person: "Harper Soto", name: "Shower chair" }];
const MISSED_CHECKLISTS: { site: string; weeksAgo: number }[] = [
  { site: CEDAR, weeksAgo: 3 },
  { site: CEDAR, weeksAgo: 6 },
  { site: WILLOW, weeksAgo: 2 },
  { site: WILLOW, weeksAgo: 5 },
  { site: WILLOW, weeksAgo: 7 },
];
/** One scheduled drill not run at each home. Never the fire or medical drill. */
const MISSED_DRILLS: { site: string; monthsAgo: number }[] = [{ site: CEDAR, monthsAgo: 1 }, { site: WILLOW, monthsAgo: 2 }];
/**
 * The phone's Home shows today under way, never finished and never empty: this
 * week's checklist is part answered at each home (more each day), and one note
 * waits for its shift to end. A manager sees both; a DSP does not see checklists.
 */
const CHECKLIST_PROGRESS = { first: 6, perDay: 3 };
/** Each person's own card has one certificate to renew soon. They stay cleared to work. */
const RENEW_SOON = ["Driver's License", "TB Screening"];
/** Willow's site review found one thing to fix. */
const REVIEW_FINDING = { site: WILLOW, line: "ext-grounds", comment: "Back gate latch sticks. Repair requested." };

/** The register, one plain title each. Ids are the seed's own requirement ids. */
const REQUIREMENTS: [id: number, person: number | null, site: string, title: string, category: string, owner: string, dueIn: number, soon?: boolean][] = [
  [701, 101, CEDAR, "Acknowledge updated PCSP", "PCSP acknowledgments", "alex.morgan", 189],
  [702, 102, CEDAR, "Renew medication delegation", "Nursing delegations", "taylor.reed", 160],
  [703, null, WILLOW, "Record monthly emergency drill", "Emergency drills", "james.wilson", 31],
  [706, 103, WILLOW, "Acknowledge specialized diet plan", "PCSP acknowledgments", "jordan.lee", 21, true],
  [709, 101, CEDAR, "Review updated supervision requirement", "PCSP acknowledgments", "sarah.mitchell", 120],
  [711, 101, CEDAR, "Acknowledge seizure protocol", "PCSP acknowledgments", "alex.morgan", 189],
  [712, 102, CEDAR, "Acknowledge fall prevention protocol", "PCSP acknowledgments", "alex.morgan", 189],
  [713, 103, WILLOW, "Verify feeding supplies", "Equipment checks", "jordan.lee", 38],
  [714, 104, WILLOW, "Acknowledge blood pressure protocol", "PCSP acknowledgments", "casey.adams", 189],
  [735, 101, CEDAR, "Check wheelchair and shower chair", "Equipment checks", "alex.morgan", 38],
  [736, 102, CEDAR, "Check gait belt", "Equipment checks", "taylor.reed", 38],
  [737, 103, WILLOW, "Complete feeding delegation", "Nursing delegations", "casey.adams", 145],
  [738, 104, WILLOW, "Check shower chair", "Equipment checks", "casey.adams", 38],
  [759, 101, CEDAR, "Complete rescue medication delegation", "Nursing delegations", "taylor.reed", 145],
  [760, 102, CEDAR, "Acknowledge current PCSP", "PCSP acknowledgments", "taylor.reed", 189],
  [761, 103, WILLOW, "Acknowledge current PCSP", "PCSP acknowledgments", "casey.adams", 189],
  [762, 104, WILLOW, "Acknowledge current PCSP", "PCSP acknowledgments", "jordan.lee", 189],
  [783, 101, CEDAR, "Complete positive support training", "Behavior plan training", "alex.morgan", 210],
  [784, 102, CEDAR, "Complete community safety training", "Behavior plan training", "alex.morgan", 210],
  [785, 103, WILLOW, "Complete positive behavior support training", "Behavior plan training", "jordan.lee", 25, true],
  [786, 104, WILLOW, "Complete blood pressure delegation", "Nursing delegations", "jordan.lee", 145],
  [807, 101, CEDAR, "Review annual plan meeting notes", "Required forms", "sarah.mitchell", 175],
  [808, 102, CEDAR, "Review annual plan meeting notes", "Required forms", "sarah.mitchell", 175],
  [809, 103, WILLOW, "Review annual plan meeting notes", "Required forms", "james.wilson", 175],
  [810, 104, WILLOW, "Review annual plan meeting notes", "Required forms", "james.wilson", 175],
];

const COURSES: [key: string, title: string, category: string, hours: number, delivery: "self_paced" | "in_person" | "hm_led", description: string][] = [
  ["rights", "Individual Rights and Dignity", "Rights", 1, "self_paced", "How to protect choice, privacy and respect in daily support."],
  ["abuse", "Recognizing and Reporting Abuse and Neglect", "Safety", 2, "self_paced", "Warning signs, first steps, and how to make a report the same shift."],
  ["privacy", "Protecting Health Information", "Privacy", 1, "self_paced", "Handling records, photos and conversations with care."],
  ["meds", "Medication Administration Refresher", "Health", 4, "in_person", "The six rights, the MAR, counts, and what to do about a refusal."],
  ["seizure", "Seizure First Aid", "Health", 1.5, "in_person", "Timing, positioning, rescue medication and when to call 911."],
  ["mealtime", "Safe Mealtimes and Choking Response", "Health", 1.5, "hm_led", "Textures, pacing, positioning and choking response."],
  ["emergency", "Emergency Drills and Evacuation", "Safety", 1, "hm_led", "Walk the exits, meeting place and drill record for the home."],
  ["support", "Positive Behavior Support", "Support", 3, "in_person", "Understanding needs, preventing distress and calm responses."],
  ["notes", "Writing Clear Shift Notes", "Documentation", 1, "self_paced", "Facts, plain words and finishing notes before the shift ends."],
];

const STAFF_CONTACTS: Record<string, [string, string]> = {
  "sarah.mitchell": ["Daniel Mitchell", "Spouse"], "james.wilson": ["Renee Wilson", "Spouse"], "alex.morgan": ["Marcus Morgan", "Sibling"],
  "taylor.reed": ["Priya Reed", "Sibling"], "jordan.lee": ["Sam Lee", "Parent"], "casey.adams": ["Jamie Adams", "Partner"], "cameron.price": ["Robin Price", "Spouse"],
};

export function buildEvergreenShowcase(input: ShowcaseInput): {
  writes: ShowcaseWrite[];
  files: ShowcaseFile[];
  /** Records the database accepts only from a signed-in nurse. */
  asNurse: ShowcaseWrite[];
} {
  const { now, existing } = input;
  const today = centralTodayIso(now);
  const day = (offset: number) => addDaysIso(today, offset);
  const at = (offset: number, time = "10:00") => centralInstant(day(offset), time);
  const db = createEvergreenSeed();
  const writes: ShowcaseWrite[] = [];
  const files: ShowcaseFile[] = [];

  /* ---- people and ids ---- */
  const nameOf = new Map(db.profiles.map((row) => [row.username, row.fullName]));
  const staff = (username: string) => {
    const id = input.users[username];
    if (!id) throw new Error(`Evergreen staff not found: ${username}`);
    return { id, name: nameOf.get(username) ?? username };
  };
  const sarah = staff("sarah.mitchell");
  const james = staff("james.wilson");
  const nurse = staff("cameron.price");
  const team: Record<string, string[]> = {
    [CEDAR]: ["alex.morgan", "taylor.reed", "cameron.price", "sarah.mitchell"],
    [WILLOW]: ["jordan.lee", "casey.adams", "james.wilson"],
  };
  const homeOf = (username: string) => (team[WILLOW].includes(username) ? WILLOW : CEDAR);
  const manager = (site: string) => (site === WILLOW ? james : sarah);
  const fixtureStaff = new Map(db.profiles.map((row) => [row.id, input.users[row.username] ?? null]));

  /* ---- who is on shift, and the one slip ---- */
  const thisWeek = weekOfSundayIso(today);
  const nowClock = centralClock(now).slice(11);
  /** The schedule starts this week, and always holds yesterday: a note is owed only for a shift someone worked. */
  const scheduleFrom = [thisWeek, day(-1)].sort()[0];
  const cover: Record<string, [weekday: string, evening: string, float: string]> = { [CEDAR]: ["alex.morgan", "taylor.reed", "cameron.price"], [WILLOW]: ["jordan.lee", "casey.adams", "james.wilson"] };
  const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const onShift = (site: string, date: string) => {
    const [first, second, float] = cover[site];
    const weekday = weekdayOf(date);
    return { day: staff(weekday >= 1 && weekday <= 5 ? first : float), evening: staff(weekday === 1 || weekday === 2 ? float : second) };
  };
  /** Nobody is scheduled overnight, so the app asks one of the home's DSPs for that note: the third turn through the list by name. */
  const overnightWriter = (site: string) => {
    const dsps = [...cover[site].slice(0, 2).map(staff), ...(input.others ?? []).filter((seat) => seat.dspSite === site)].sort((a, b) => a.name.localeCompare(b.name));
    return dsps[2 % dsps.length];
  };
  /** The shift a Cedar DSP works each day, and the note and dose record that shift can leave behind. */
  const slip = (date: string) => (weekdayOf(date) >= 1 && weekdayOf(date) <= 5
    ? { block: "day", ends: "15:00", medication: "Sertraline", time: "08:00" } as const
    : { block: "evening", ends: "23:00", medication: "Levetiracetam", time: "20:00" } as const);
  const SLIP_PERSON = "morgan";

  const initials = (name: string) => name.split(" ").map((part) => part[0]).join("");

  const push = (table: string, mode: ShowcaseWrite["mode"], rows: ShowcaseRow[], conflict = "id") => {
    if (rows.length) writes.push({ table, mode, conflict, rows });
  };
  /** The id on file for a natural key, or a stable new one. */
  const idFor = (table: string, key: Record<string, unknown>) =>
    (existing[table]?.find((row) => Object.entries(key).every(([column, value]) => (row[column] ?? null) === value))?.id as string | undefined) ??
    showcaseId(`${table}:${Object.values(key).join(":")}`);

  /** Fixture rows as hosted rows: snake_case, uuid ids, hosted staff, no future dates. */
  const convert = (rows: readonly object[] | undefined, options: { rename?: Record<string, string>; drop?: string[]; add?: ShowcaseRow; dates?: string[] } = {}): ShowcaseRow[] => {
    const out: ShowcaseRow[] = [];
    for (const source of rows ?? []) {
      let absent = false;
      const value = (item: unknown): unknown => {
        if (typeof item === "string" && fixtureStaff.has(item)) {
          const mapped = fixtureStaff.get(item);
          if (!mapped) absent = true;
          return mapped;
        }
        if (Array.isArray(item)) return item.map(value);
        if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, value(child)]));
        return item;
      };
      const row: ShowcaseRow = {};
      for (const [key, raw] of Object.entries(source)) {
        if (raw === undefined || options.drop?.includes(key)) continue;
        const column = options.rename?.[key] ?? snake(key);
        const isKey = /(^id|_id|Id|_by)$/.test(key) || key === "id";
        const mapped = value(raw);
        row[column] = mapped === "" && /(_id|_by|_at|_on|_date)$/.test(column) ? null : isKey && typeof mapped === "string" && !["item_id"].includes(column) ? showcaseId(mapped) : mapped;
      }
      for (const column of options.dates ?? []) if (typeof row[column] === "string" && (row[column] as string) > today) row[column] = today;
      for (const [column, item] of Object.entries(row)) {
        if (/_at$/.test(column) && typeof item === "string" && Date.parse(item) > now.getTime()) row[column] = now.toISOString();
      }
      if (!absent) out.push({ ...row, ...options.add });
    }
    return out;
  };
  const chartFile = (key: string, story: PersonStory, kind: string, title: string, lines: string[], extra: ShowcaseRow = {}) => {
    const id = showcaseId(`file:${key}`);
    const path = `${AGENCY_ID}/${story.id}/${id}.pdf`;
    files.push({ bucket: "care-plan-docs", path, contentType: "application/pdf", pdf: { title, lines: [`Individual: ${story.name}`, ...lines] } });
    return { id, agency_id: AGENCY_ID, individual_id: story.id, kind, name: `${title}.pdf`, mime: "application/pdf", storage_path: path, title, renewal_id: null, evidence_kind: null, ...extra };
  };

  /* ---- face sheets and photos ---- */
  push("individual_profiles", "upsert", PEOPLE.map((story) => {
    const base = db.individuals.find((row) => row.id === story.id)!.profile!;
    const phone = base.phone || "573-555-0144";
    const profile: IndividualProfile = {
      ...base, phone, ...story.profile,
      specializedDiet: story.profile.specializedDiet ?? base.specializedDiet,
      allergiesStamp: { createdBy: nurse.id, createdByName: nurse.name, createdAt: "2026-01-20T16:00:00.000Z", updatedBy: "", updatedByName: "", updatedAt: "" },
      providerContacts: [
        ...base.providerContacts.map((row) => ({ ...row, id: showcaseId(row.id) })),
        { id: showcaseId(`dentist-${story.key}`), name: "Dr. Alan Whitfield", role: "dentist", phone: "573-555-0151", email: "", address: "300 E Broadway, Columbia, MO 65201", notes: "Annual exam and cleaning." },
        { id: showcaseId(`eyes-${story.key}`), name: "Dr. Lena Ortiz", role: "optometrist", phone: "573-555-0157", email: "", address: "510 Nifong Blvd, Columbia, MO 65203", notes: "Annual vision exam." },
      ] as IndividualProfile["providerContacts"],
    };
    return { id: idFor("individual_profiles", { individual_id: story.id }), agency_id: AGENCY_ID, individual_id: story.id, profile };
  }));
  push("individual_photos", "insert", PEOPLE.map((story) => {
    const id = showcaseId(`photo:${story.key}`);
    const path = `${AGENCY_ID}/${story.id}/${id}.jpg`;
    files.push({ bucket: "individual-photos", path, contentType: "image/jpeg", asset: `${story.key}.jpg` });
    return { id, agency_id: AGENCY_ID, individual_id: story.id, storage_path: path, taken_on: day(-30), uploaded_by: sarah.id, uploaded_by_name: sarah.name };
  }));

  /* ---- annuals with evidence ---- */
  const annuals = [
    ["annual_physical", "Annual physical", 96, "doctor_notes"], ["vision", "Vision exam", 140, "consultation"], ["dental", "Dental exam", 74, "consultation"],
    ["flu_shot", "Flu shot", 60, "pdf"], ["physician_orders", "Physician orders / equipment", 118, "physician_orders"],
  ] as const;
  const renewals: ShowcaseRow[] = [];
  const evidence: ShowcaseRow[] = [];
  PEOPLE.forEach((story, index) => annuals.forEach(([kind, title, ago, evidenceKind]) => {
    const done = day(-ago - index * 9);
    // Keep an annual that is still current, so its dates go on matching the PDF behind it.
    const kept = existing.clinical_renewals?.find((row) => row.individual_id === story.id && row.kind === kind && row.file_id && String(row.next_due_on ?? "") > day(45));
    if (kept) return;
    const file = chartFile(`annual-${story.key}-${kind}-${done}`, story, "renewal", `${title} ${done.slice(0, 4)}`, [`Completed: ${done}`, `Next due: ${addMonths(done, 12)}`, "Result: No new concerns. Continue the current plan."], { evidence_kind: evidenceKind });
    evidence.push(file);
    renewals.push({
      id: idFor("clinical_renewals", { individual_id: story.id, kind }), agency_id: AGENCY_ID, individual_id: story.id, kind, title, interval_months: 12,
      last_uploaded_on: done, next_due_on: addMonths(done, 12), last_document_title: file.title, last_evidence_kind: evidenceKind, file_id: file.id,
    });
  }));

  /* ---- medications: script → order → medication → counts → doses ---- */
  const meds = db.medications.map((med) => ({ med, id: showcaseId(med.id), story: PEOPLE.find((row) => row.id === med.individualId)!, order: showcaseId(`order:${med.id}`), rx: PRESCRIBED[med.name] }));
  const scripts = new Map(meds.map(({ med, id, story, rx }) => [id, chartFile(`script-${med.id}`, story, "prescription", `Prescription - ${med.name}`, [`${med.name} ${med.strength}`, `Directions: ${rx.schedule}`, `For: ${rx.reason}`, `Prescriber: ${rx.by} (fictional)`])]));
  push("chart_files", "insert", [...evidence, ...scripts.values()]);
  push("clinical_renewals", "upsert", renewals);
  const timesOf = (medicationId: string) => [...(db.medInventory?.find((row) => row.medicationId === medicationId)?.doseTimes ?? [])].sort();
  const doseKey = (medication: unknown, date: unknown, time: unknown) => `${medication}|${date}|${time}`;
  const slipDose = (date: string) => ({ medication: meds.find(({ med }) => med.name === slip(date).medication)!.id, date, time: slip(date).time });
  // A signed dose can never be taken back, so the open one is the newest slip that is past its hour and not signed on file.
  // Today's is left alone either way: signing it now would leave nothing to show later in the day.
  const marked = new Set((existing.med_dose_marks ?? []).map((row) => doseKey(row.medication_id, row.dose_date, row.dose_time)));
  const openDose = [0, -1, -2, -3].map((offset) => slipDose(day(offset)))
    .find(({ medication, date, time }) => Date.parse(centralInstant(date, time)) + 3_600_000 < now.getTime() && !marked.has(doseKey(medication, date, time)));
  const unsigned = new Set([slipDose(today), ...(openDose ? [openDose] : [])].map(({ medication, date, time }) => doseKey(medication, date, time)));
  const signedToday = (medicationId: string) => timesOf(medicationId).filter((time) => time <= nowClock && !unsigned.has(doseKey(showcaseId(medicationId), today, time))).length;
  const counted = (med: (typeof meds)[number]["med"]) => (med.kind === "prn" ? med.remainingPills : 45 * med.pillsPerDay);
  push("medications", "upsert", meds.map(({ med, id }) => ({
    id, agency_id: AGENCY_ID, individual_id: med.individualId, name: med.name, strength: med.strength, kind: med.kind, controlled: med.controlled, pills_per_day: med.pillsPerDay,
    remaining_pills: counted(med) - signedToday(med.id), last_delivery_on: day(-1), last_countdown_on: today, prescription_file_id: scripts.get(id)!.id,
  })));
  push("medication_orders", "insert", meds.map(({ med, id, order, rx }) => ({
    id: order, agency_id: AGENCY_ID, individual_id: med.individualId, medication_name: med.name, dose: med.strength, route: "Oral", schedule: rx.schedule, schedule_times: timesOf(med.id), is_prn: med.kind === "prn",
    start_date: day(-120), end_review_date: day(150), prescriber_name: rx.by, reason: rx.reason, status: "active", medication_id: id, prescription_file_id: scripts.get(id)!.id,
    created_by: nurse.id, created_by_name: nurse.name, created_at: at(-120, "09:00"), activated_by: nurse.id, activated_by_name: nurse.name, activated_at: at(-120, "09:20"),
  })));
  // Orders and medications point at each other, so the link back comes last.
  push("medications", "update", meds.map(({ id, order }) => ({ id, source_order_id: order })));
  // Decisions go in while a reconciliation is open; the nurse's sign-off closes it for good.
  const closed = new Set((existing.medication_reconciliations ?? []).filter((row) => row.status === "completed").map((row) => row.id));
  // The nurse works at Cedar and cannot open Willow charts.
  const checks = PEOPLE.filter((story) => story.siteId === homeOf("cameron.price")).map((story) => ({ story, id: showcaseId(`reconciliation:${story.key}`) })).filter(({ id }) => !closed.has(id));
  const asNurse: ShowcaseWrite[] = checks.length === 0 ? [] : [
    { table: "medication_reconciliations", mode: "insert", conflict: "id", rows: checks.map(({ story, id }) => ({
      id, agency_id: AGENCY_ID, individual_id: story.id, trigger: "order_change", status: "in_progress", started_by: nurse.id, started_by_name: nurse.name,
    })) },
    { table: "medication_reconciliation_items", mode: "insert", conflict: "id", rows: checks.flatMap((check) => meds.filter((row) => row.story === check.story).map(({ med, id, order }) => ({
      id: showcaseId(`reconciliation-item:${med.id}`), agency_id: AGENCY_ID, reconciliation_id: check.id, order_id: order, medication_id: id, medication_label: `${med.name} ${med.strength}`, decision: "continue", discrepancy: false, note: "",
    }))) },
    { table: "medication_reconciliations", mode: "update", conflict: "id", rows: checks.map(({ id }) => ({
      id, status: "completed", signed_off_by: nurse.id, signed_off_by_name: nurse.name, signed_off_at: now.toISOString(), sign_off_note: "Orders, scripts and bottles match. No discrepancies.",
    })) },
  ];
  const scheduled = meds.filter(({ med }) => med.kind === "scheduled");
  push("med_inventory", "insert", scheduled.map(({ med, id }) => ({
    id: showcaseId(`inventory:${med.id}`), agency_id: AGENCY_ID, individual_id: med.individualId, medication_id: id, low_threshold_days: 7, dose_times: timesOf(med.id),
  })), "agency_id,medication_id");
  push("medication_deliveries", "upsert", meds.map(({ med, id }) => ({
    id: showcaseId(`delivery:${med.id}`), agency_id: AGENCY_ID, medication_id: id, counted_on: day(-1), remaining_pills: counted(med), pills_per_day: med.pillsPerDay, recorded_by: nurse.id, created_at: at(-1, "22:30"),
  })));
  push("med_dose_marks", "insert", scheduled.flatMap(({ med, id, story }) => {
    return Array.from({ length: 36 }, (_, i) => i - 35).flatMap((offset) => timesOf(med.id).filter((time) => (offset < 0 || time <= nowClock) && !unsigned.has(doseKey(id, day(offset), time))).map((time) => {
      const giver = onShift(story.siteId, day(offset))[time < "15:00" ? "day" : "evening"];
      const due = Date.parse(at(offset, time));
      return {
        id: showcaseId(`mark:${med.id}:${day(offset)}:${time}`), agency_id: AGENCY_ID, individual_id: story.id, medication_id: id, dose_date: day(offset), dose_time: time, status: "given",
        marked_by: giver.id, marked_by_name: giver.name, marked_at: new Date(Math.min(due + 4 * 60_000, now.getTime())).toISOString(), late: false,
      };
    }));
  }), "agency_id,medication_id,dose_date,dose_time");
  push("prn_dose_logs", "insert", meds.filter(({ med }) => med.name === "Melatonin").flatMap(({ med, id }) => [3, 9, 16].map((ago, index) => ({
    id: showcaseId(`prn:${med.id}:${day(-ago)}`), agency_id: AGENCY_ID, medication_id: id, logged_on: day(-ago), logged_at: at(-ago, "21:30"), pills_used: 1, remaining_after: counted(med) + index,
    logged_by: staff("taylor.reed").name, logged_by_user_id: staff("taylor.reed").id, reason: "Trouble falling asleep", follow_up: "Asleep within 30 minutes",
  }))));

  /** The RN form behind a delegation: instructed, checked off and signed by each named person. */
  const delegationForm = (story: PersonStory) => {
    const named = team[story.siteId].filter((username) => username !== "cameron.price" && username !== "sarah.mitchell").map(staff);
    return {
      ...blankDelegationForm(), purpose: story.delegation[0], procedures: story.delegation[1], observeReportDo: "Record the result the same shift. Call the nurse with any change or question.", nonTransferableAcknowledged: true,
      inspectionInterval: "Monthly", inspectionCadence: "Monthly", reviewDate: day(60),
      instructingProfessional: { name: nurse.name, title: "Registered nurse", signedAt: at(-141, "15:00"), contactNumber: "573-555-0126" },
      delegatingRn: { name: nurse.name, signatureName: nurse.name, dateSigned: day(-141), contactNumber: "573-555-0126" },
      roster: blankDelegationRoster().map((row, index) => (named[index]
        ? { ...row, printName: named[index].name, title: named[index].id === james.id ? "House manager" : "Direct support professional", staffUserId: named[index].id, staffSignature: named[index].name, signatureName: named[index].name, signedAt: at(-140, "13:00"), initials: initials(named[index].name), competency: [...DELEGATION_COMPETENCY_ITEMS] }
        : row)),
    };
  };

  /* ---- PCSP: upload → extraction → reviewed and turned-on items ---- */
  const uploads: ShowcaseRow[] = [];
  const extractions: ShowcaseRow[] = [];
  const items: ShowcaseRow[] = [];
  const obligations: ShowcaseRow[] = [];
  const signatures: ShowcaseRow[] = [];
  for (const story of PEOPLE) {
    const profile = db.individuals.find((row) => row.id === story.id)!;
    const facts = profile.profile!;
    const uploadId = showcaseId(`pcsp:${story.key}`);
    const extractionId = showcaseId(`extraction:${story.key}`);
    const filename = `${story.key}-pcsp-2026.pdf`;
    const path = `${AGENCY_ID}/${uploadId}/${filename}`;
    const myMeds = meds.filter((row) => row.story === story);
    const diet = story.profile.specializedDiet ?? facts.specializedDiet;
    const supports = story.profile.behaviorSupports ?? facts.behaviorSupports;
    files.push({ bucket: "pcsp-documents", path, contentType: "application/pdf", pdf: { title: "Person-Centered Service Plan", lines: [`Individual: ${story.name}`, `Plan dates: ${PLAN.implementationStart} to ${PLAN.implementationEnd}`, "Goals:", ...story.goals.map((goal) => `- ${goal}`), "Protocols:", ...story.protocols.map(([name]) => `- ${name}`), `Diet: ${diet}`] } });
    uploads.push({ id: uploadId, agency_id: AGENCY_ID, individual_id: story.id, site_id: story.siteId, document_type: "pcsp", original_filename: filename, mime_type: "application/pdf", storage_path: path, uploaded_by: sarah.id, uploaded_at: at(-150), status: "activated" });
    extractions.push({
      id: extractionId, agency_id: AGENCY_ID, upload_id: uploadId, schema_version: 1, model: "fictional-demo", confidence: {}, created_at: at(-150, "10:05"),
      extracted_data: {
        individual: { full_name: story.name, date_of_birth: profile.dateOfBirth, medicaid_id: story.profile.medicaidNumber ?? null },
        plan: { effective_date: PLAN.implementationStart, expiry_date: PLAN.implementationEnd, annual_review_due_date: "2027-05-15" },
        outcomes: story.goals.map((title) => ({ title, description: "Staff offer support and record progress each shift.", tracking_frequency: "each shift", measurement: "Yes or no" })),
        protocols_referenced: story.protocols.map(([name]) => ({ name, category: "Health and safety" })),
        diagnoses: [{ name: facts.diagnosis }],
        allergies: facts.allergies.map((row) => ({ allergen: row.allergen, reaction: row.reaction, allergy_type: "other" })),
        medications: myMeds.map(({ med, rx }) => ({ name: med.name, dose: med.strength, route: "Oral", frequency: rx.schedule, purpose: rx.reason, prescriber: rx.by })),
        providers: [{ name: story.doctor, role: story.practice }, { name: "Dr. Alan Whitfield", role: "Dentist" }, { name: "Dr. Lena Ortiz", role: "Optometrist" }],
        dietary: { description: diet },
        behavioral_supports: [{ behavior: "Daily support", description: supports, strategies: [story.protocols[1][1]] }],
        staff_training_requirements: story.protocols.map(([name]) => ({ topic: name, due_date: null })),
        physician_orders: story.orders.map(([category, description, frequency]) => ({ category, description, frequency, date: day(-118) })),
        signatures: [{ role: story.relationship, name: story.signer, signed: true, date: "2026-06-18" }, { role: "Agency representative", name: sarah.name, signed: true, date: "2026-06-18" }],
      },
    });
    const planItems: [type: string, title: string, detail: ShowcaseRow][] = [
      ...story.goals.map((title): [string, string, ShowcaseRow] => ["isp_goal", title, { tracking_frequency: "each shift" }]),
      ["diagnosis", facts.diagnosis, {}],
      ...facts.allergies.map((row): [string, string, ShowcaseRow] => ["allergy", `Allergy: ${row.allergen}`, { reaction: row.reaction }]),
      ...myMeds.map(({ med, rx }): [string, string, ShowcaseRow] => ["medication", `${med.name} ${med.strength}`, { frequency: rx.schedule, purpose: rx.reason }]),
      ["provider", `${story.doctor}, ${story.practice}`, {}],
      ["diet_order", diet, {}],
      ["behavior_support", supports, {}],
      ...story.orders.map(([category, title, frequency]): [string, string, ShowcaseRow] => ["physician_order", title, { category, frequency }]),
      ...story.protocols.map(([name]): [string, string, ShowcaseRow] => ["training_requirement", `${name} training`, {}]),
    ];
    planItems.forEach(([type, title, detail], index) => items.push({
      id: showcaseId(`item:${story.key}:${index}`), agency_id: AGENCY_ID, extraction_id: extractionId, item_type: type, title, detail, due_date: null, confidence: 0.98, needs_human_check: false, status: "activated", created_at: at(-150, "10:06"),
    }));

    const version = db.versions.find((row) => row.status === "active" && db.documents.find((doc) => doc.id === row.documentId)?.individualId === story.id);
    const duty = (key: string, kind: string, title: string, detail: string, extra: ShowcaseRow = {}) => {
      const id = showcaseId(`obligation:${story.key}:${key}`);
      obligations.push({
        id, agency_id: AGENCY_ID, individual_id: story.id, kind, mode: "required", title, detail, source_page: null, document_version_id: kind === "delegation" ? null : version?.id ?? null, enabled: true,
        frequency: kind === "shift_task" ? "Each shift" : "On plan update", shift_periods: kind === "shift_task" ? [DAY] : [], expires_on: kind === "pcsp" ? PLAN.implementationEnd : null, created_from: "manual", inventory_state: "present", proposed: false,
        delegating_rn_user_id: null, rn_signed_at: null, rn_signature_name: null, rn_signature_mark: null, delegation_form: {}, ...extra,
      });
      // Everyone listed can be assigned to either home, so everyone has signed.
      SHOWCASE_USERNAMES.map(staff).forEach((member, index) => signatures.push({
        id: showcaseId(`signature:${id}:${member.name}`), agency_id: AGENCY_ID, obligation_id: id, user_id: member.id, staff_name: member.name, opened_at: at(-140 + index, "11:00"), signed_at: at(-140 + index, "11:12"), signature_name: member.name, signature_mark: member.name,
      }));
    };
    duty("pcsp", "pcsp", `PCSP for ${story.name}`, "I have read and understood the current PCSP and had time to ask questions.");
    story.protocols.forEach(([title, detail], index) => duty(`protocol-${index}`, "protocol", title, detail));
    story.tasks.forEach(([title, detail], index) => duty(`task-${index}`, "shift_task", title, detail));
    duty("delegation", "delegation", story.delegation[0], story.delegation[1], { frequency: "As delegated", delegating_rn_user_id: nurse.id, rn_signed_at: at(-141, "15:00"), rn_signature_name: nurse.name, rn_signature_mark: nurse.name, delegation_form: delegationForm(story) });
    duty("equipment", "inventory", "Adaptive equipment and supplies", story.orders[0][1]);
  }
  push("document_uploads", "insert", uploads);
  push("document_extractions", "insert", extractions);
  push("document_trackable_items", "insert", items);
  push("obligations", "upsert", obligations);
  push("obligation_signatures", "insert", signatures, "obligation_id,user_id");
  push("individual_physician_orders", "insert", PEOPLE.flatMap((story) => story.orders.map(([category, description, frequency], index) => ({
    id: showcaseId(`physician-order:${story.key}:${index}`), agency_id: AGENCY_ID, individual_id: story.id, category, description, frequency, source: "annual_order", status: "active", last_signed_on: day(-118), created_by: nurse.id,
  }))));
  push("individual_care_plans", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`care-plan:${story.key}`), agency_id: AGENCY_ID, individual_id: story.id, title: story.carePlan.title, status: "active", created_by: nurse.id, created_at: at(-130), approved_by: sarah.id, approved_at: at(-129),
    items: [{ need: story.carePlan.need, goal: story.carePlan.goal, interventions: story.carePlan.interventions, roles: ["dsp", "nurse"], review_on: day(75) }],
  })));
  push("care_plan_acknowledgements", "insert", PEOPLE.flatMap((story) => team[story.siteId].map(staff).map((member) => ({ plan_id: showcaseId(`care-plan:${story.key}`), user_id: member.id, acknowledged_at: at(-127) }))), "plan_id,user_id");
  const screeningTypes = [["fall", "Fall risk assessment", 40, "Low risk. Current supports are working."], ["skin", "Skin integrity check", 12, "Skin intact. No new concerns."], ["mood", "Depression screening (PHQ-2)", 55, "Score 0. No concerns."]] as const;
  push("health_screening_types", "insert", screeningTypes.map(([key, name]) => ({ id: showcaseId(`screening-type:${key}`), agency_id: AGENCY_ID, name, due_soon_days: 14, enabled: true })));
  push("individual_health_screenings", "insert", PEOPLE.flatMap((story) => screeningTypes.map(([key, , ago, note]) => ({
    id: showcaseId(`screening:${story.key}:${key}`), agency_id: AGENCY_ID, individual_id: story.id, type_id: showcaseId(`screening-type:${key}`), last_completed_on: day(-ago), due_on: day(365 - ago), completed_on: day(-ago), result_note: note, follow_up: "",
  }))));

  /* ---- consents and rights (signed records are final, so: insert once) ---- */
  const signedOn = day(-60);
  const signer = (story: PersonStory) => ({ printedName: story.signer, authority: story.authority, authorityOther: "", signature: story.signer, witness: manager(story.siteId).name, signedOn, accepted: true });
  const choice = (key: string) => (key === "media" ? "group" : "yes");
  push("consent_packets", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`consent-packet:${story.key}`), agency_id: AGENCY_ID, individual_id: story.id, created_by: sarah.id, created_at: at(-62), status: "signed", generated_at: at(-62), sent_at: at(-61), opened_at: at(-60, "09:30"), signed_at: at(-60), outstanding_after_days: 7,
    snapshot: { individualName: story.name, agencyName: "Evergreen Care", signerName: story.signer, effectiveOn: signedOn, reviewOn: day(305), copyVersion: PACKET_COPY_VERSION, items: PACKET_ITEMS, healthScope: HEALTH_SCOPE, sections: PACKET_SECTIONS },
    choices: Object.fromEntries(PACKET_ITEMS.map((item) => [item.key, choice(item.key)])), signer: signer(story),
  })));
  // "Other" is not in the standard packet, so it is signed on a short one of its own.
  const other = (story: PersonStory) => ({ typeId: "other", key: "other", title: "Weekend visits with family", text: `${story.name} may go on weekend visits with family. Staff send the medication list and emergency contacts along.` });
  push("consent_packets", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`consent-packet-other:${story.key}`), agency_id: AGENCY_ID, individual_id: story.id, created_by: sarah.id, created_at: at(-59), status: "signed", generated_at: at(-59), sent_at: at(-59), opened_at: at(-58, "09:30"), signed_at: at(-58), outstanding_after_days: 7,
    snapshot: { individualName: story.name, agencyName: "Evergreen Care", signerName: story.signer, effectiveOn: day(-58), reviewOn: day(305), copyVersion: PACKET_COPY_VERSION, items: [other(story)], healthScope: HEALTH_SCOPE, sections: [] },
    choices: { other: "yes" }, signer: { ...signer(story), signedOn: day(-58) },
  })));
  push("individual_consents", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`consent:${story.key}:other`), agency_id: AGENCY_ID, individual_id: story.id, type_id: "other", created_by: sarah.id, activated_at: at(-58), activated_by: null, packet_id: showcaseId(`consent-packet-other:${story.key}`),
    details: {
      covers: other(story).text, outcome: "yes", giver: story.authority === "Self" ? "individual" : story.authority === "Guardian" ? "guardian" : "representative", giverName: story.signer, relationship: story.authority,
      signedOn: day(-58), effectiveOn: day(-58), reviewOn: day(305), packetId: showcaseId(`consent-packet-other:${story.key}`),
    },
  })));
  push("individual_consents", "insert", PEOPLE.flatMap((story) => PACKET_ITEMS.map((item) => ({
    id: showcaseId(`consent:${story.key}:${item.typeId}`), agency_id: AGENCY_ID, individual_id: story.id, type_id: item.typeId, created_by: sarah.id, activated_at: at(-60), activated_by: null, packet_id: showcaseId(`consent-packet:${story.key}`),
    details: {
      covers: item.text, outcome: choice(item.key), giver: story.authority === "Self" ? "individual" : story.authority === "Guardian" ? "guardian" : "representative", giverName: story.signer, relationship: story.authority,
      signedOn, effectiveOn: signedOn, reviewOn: day(305), packetId: showcaseId(`consent-packet:${story.key}`),
    },
  }))));
  push("rights_packets", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`rights:${story.key}`), agency_id: AGENCY_ID, individual_id: story.id, created_by: sarah.id, created_at: at(-60, "09:00"), signer_name: story.signer, reviewed_by: manager(story.siteId).name, packet_on: signedOn, status: "signed",
    signer: { printedName: story.signer, authority: story.authority, authorityOther: "", signature: story.signer, witness: manager(story.siteId).name, accepted: true }, signed_at: at(-60, "09:20"), copy_version: RIGHTS_PACKET_COPY_VERSION,
  })));

  /* ---- plans, notes and daily records from the walkthrough fixture ---- */
  push("isp_scoring_methods", "insert", convert(db.ispScoringMethods));
  push("isp_programs", "insert", convert(db.ispPrograms, { add: { effective_on: PLAN.implementationStart, expires_on: PLAN.implementationEnd, status: "approved", approved_by: sarah.id, approved_by_name: sarah.name, approved_at: "2026-06-25T15:00:00.000Z" } }));
  push("isp_program_tasks", "insert", convert(db.ispProgramTasks));
  const alex = staff("alex.morgan");
  // Every shift of the last week has its note, from the person who worked it, but for the one slip.
  const notesFrom = day(-7);
  const slipNote = (date: string) => showcaseId(noteKey(SLIP_PERSON, date, slip(date).block));
  const passed = (date: string, time: string, hours: number) => Date.parse(centralInstant(date, time)) + hours * 3_600_000 <= now.getTime();
  const worked = Array.from({ length: 8 }, (_, i) => day(i - 7)).flatMap((date) => PEOPLE.flatMap((story) => {
    const people = onShift(story.siteId, date);
    const first = story.name.split(" ")[0];
    const goal = story.goals[weekdayOf(date) % story.goals.length].toLowerCase();
    return ([
      { block: "day", label: DAY, starts: "07:00", author: people.day, summary: `Day: ${first} worked on "${goal}" with support. Mood was good and meals went well.` },
      { block: "evening", label: EVENING, starts: "15:00", author: people.evening, summary: `Evening: ${first} had dinner with the household and chose the evening activity. Settled well after.` },
      { block: "overnight", label: OVERNIGHT, starts: "23:00", author: overnightWriter(story.siteId), summary: `Overnight: ${first} slept through. Checks were done on time with nothing to report.` },
    ] as const).filter(({ starts }) => passed(date, starts, 2)).map(({ block, label, author, summary }) => {
      const program = db.ispPrograms.find((row) => row.individualId === story.id)!;
      const ends = block === "day" ? centralInstant(date, "14:40") : block === "evening" ? centralInstant(date, "22:40") : centralInstant(addDaysIso(date, 1), "06:40");
      const written = new Date(Math.min(Date.parse(ends), now.getTime())).toISOString();
      return {
        program,
        note: {
          id: showcaseId(noteKey(story.key, date, block)), agency_id: AGENCY_ID, individual_id: story.id, program_id: showcaseId(program.id), note_date: date, shift: label, summary,
          time_spent_minutes: 75, staff_user_id: author.id, staff_name: author.name, created_at: written, updated_at: written, deleted_at: null,
        },
      };
    });
  }));
  // Yesterday's slip is the missing note. Today's, and one at Willow, are only not due yet, so they stay unwritten until the shift ends.
  const missingNotes = new Set([
    slipNote(day(-1)),
    ...(passed(today, slip(today).ends, 0) ? [] : [slipNote(today)]),
    ...(passed(today, "15:00", 0) ? [] : [showcaseId(noteKey("reese", today, "day"))]),
  ]);
  const added = worked.filter(({ note }) => !missingNotes.has(note.id));
  const noteOnFile = new Map((existing.shift_notes ?? []).map((row) => [row.id, row.deleted_at]));
  // An earlier run may have written yesterday's note, or taken back one that is no longer the slip.
  push("shift_notes", "update", worked.filter(({ note }) => noteOnFile.has(note.id) && Boolean(noteOnFile.get(note.id)) !== missingNotes.has(note.id))
    .map(({ note }) => ({ id: note.id, deleted_at: missingNotes.has(note.id) ? now.toISOString() : null })));
  const notes = convert(db.shiftNotes.filter((row) => !row.deletedAt && row.noteDate < notesFrom), { dates: ["note_date"] });
  push("shift_notes", "insert", [...notes, ...added.map((row) => row.note)]);
  const noteIds = new Set(notes.map((row) => row.id));
  const levelOf = (methodId: string | null | undefined) => (db.ispScoringMethods.find((row) => row.id === methodId) ?? db.ispScoringMethods[0]).levels[0].id;
  push("shift_note_task_scores", "insert", [
    ...convert(db.shiftNoteScores).filter((row) => noteIds.has(row.note_id)),
    ...added.flatMap(({ note, program }) => db.ispProgramTasks.filter((row) => row.programId === program.id).map((task) => ({
      id: showcaseId(`score:${note.id}:${task.id}`), note_id: note.id, task_id: showcaseId(task.id), level_id: levelOf((task as { scoringMethodId?: string | null }).scoringMethodId ?? (program as { scoringMethodId?: string | null }).scoringMethodId), comment: "",
    }))),
  ]);
  // The fixture has meals for two of the four. Nothing is recorded for a meal still to come.
  const served = (date: string, slot: MealSlot) => date < today || (date === today && MEAL_DUE_MINUTES[slot] <= Number(nowClock.slice(0, 2)) * 60 + Number(nowClock.slice(3)));
  push("menu_entries", "insert", convert((db.menuEntries ?? []).filter((row) => served(row.entryDate, row.mealSlot)), { dates: ["entry_date"] }));
  push("menu_entries", "insert", PEOPLE.filter((story) => MENUS[story.key]).flatMap((story) => Array.from({ length: 10 }, (_, i) => day(i - 9)).flatMap((date) =>
    (Object.keys(MENUS[story.key]) as MealSlot[]).filter((slot) => served(date, slot)).map((slot) => {
      const minutes = MEAL_DUE_MINUTES[slot];
      const recorder = onShift(story.siteId, date)[minutes < 900 ? "day" : "evening"];
      const choices = MENUS[story.key][slot];
      const eatenAt = centralInstant(date, `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
      return {
        id: showcaseId(`menu:${story.key}:${date}:${slot}`), agency_id: AGENCY_ID, site_id: story.siteId, individual_id: story.id, entry_date: date, meal_slot: slot, food_text: choices[weekdayOf(date) % choices.length], amount_eaten: "all", note: "",
        recorded_by: recorder.id, recorded_by_name: recorder.name, recorded_by_role: recorder.id === nurse.id ? "nurse" : recorder.id === james.id ? "house_manager" : "dsp", created_at: eatenAt, updated_at: eatenAt,
      };
    }))));
  push("health_track_entries", "insert", convert(db.healthTrackEntries, { dates: ["occurred_on"] }));
  const tracked = (story: PersonStory, kind: string, ago: number, title: string, details: Record<string, string>) => ({
    id: showcaseId(`track:${story.key}:${kind}:${title}`), agency_id: AGENCY_ID, individual_id: story.id, kind, occurred_on: day(-ago), title, details, flagged_abnormal: false, note: "", recorded_by_user_id: nurse.id, created_at: at(-ago, "10:30"),
  });
  push("health_track_entries", "insert", PEOPLE.flatMap((story, index) => [
    tracked(story, "immunization", 60 + index * 9, "Influenza", { vaccineName: "Influenza", doseLabel: "Annual", nextDueOn: addMonths(day(-60 - index * 9), 12) }),
    tracked(story, "immunization", 400 + index * 20, "Tdap", { vaccineName: "Tdap", doseLabel: "Booster", nextDueOn: addMonths(day(-400 - index * 20), 120) }),
    tracked(story, "lab", 95 + index * 9, "Complete blood count", { testName: "Complete blood count", resultValue: "Within range", unit: "", referenceRange: "Lab reference range" }),
    tracked(story, "vitals", 2, "Weekly vitals", { timeOfDay: "09:00", temperatureF: "98.2", systolic: String(116 + index * 3), diastolic: String(72 + index), pulse: String(70 + index), respirations: "16", oxygenSaturation: "98", weightLb: String(142 + index * 11), heightIn: "" }),
  ]));
  push("behavior_plans", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`behavior-plan:${story.key}`), agency_id: AGENCY_ID, individual_id: story.id, target_behaviors: "Leaving an activity when overwhelmed\nTurning down support when tired",
    interventions: `${story.profile.behaviorSupports ?? db.individuals.find((row) => row.id === story.id)!.profile!.behaviorSupports}\nOffer two clear choices and wait for an answer`, crisis_steps: "Give space and keep others calm\nCall the house manager\nCall 911 if anyone is in danger", active: true, created_by_user_id: sarah.id,
  })));
  push("life_events", "insert", convert(db.lifeEvents, { dates: ["event_date"] }));
  push("life_events", "insert", PEOPLE.map((story) => ({
    id: showcaseId(`life-event:${story.key}`), agency_id: AGENCY_ID, site_id: story.siteId, individual_id: story.id, event_date: day(-45), category: "milestone", title: "Reached a plan goal", note: `${story.name.split(" ")[0]} met a goal: ${story.goals[1].toLowerCase()}.`, recorded_by: manager(story.siteId).id,
  })));
  push("mileage_trips", "insert", convert(db.mileageTrips, { drop: ["backfilled"], dates: ["trip_date"] }));
  push("alone_time_windows", "insert", convert(db.aloneTimeWindows));
  // Voided-and-replaced pairs point at each other, so only standing entries are written.
  const standing = <T extends { voidedAt?: string | null; replacesEntryId?: string | null }>(rows: T[] | undefined) => (rows ?? []).filter((row) => !row.voidedAt).map((row) => ({ ...row, replacesEntryId: null, replacedByEntryId: null }));
  push("house_card_entries", "insert", convert(standing(db.houseCardEntries), { dates: ["entry_date"] }));
  push("personal_spending_entries", "insert", convert(standing(db.personalSpendingEntries), { dates: ["entry_date"] }));
  push("ger_reports", "insert", convert(db.gerReports, { dates: ["event_date"], add: { status: "approved", resolution_status: "resolved", reviewed_by_user_id: sarah.id, reviewed_at: at(-1, "16:00"), closure_note: "Reviewed with the team. Supports are in place and no further action is needed." } }));
  push("appointments", "upsert", convert(db.appointments, { drop: ["consultationFileId", "followUpForFormId"] }).map((row) => (String(row.starts_on) < today && !row.completed_at
    ? { ...row, completed_by: nurse.id, completed_by_name: nurse.name, completed_at: centralInstant(String(row.starts_on), "16:00"), visit_comments: "Visit completed. Continue the current plan." }
    : row)));

  /* ---- home checks ---- */
  const month = today.slice(0, 7);
  const months = [3, 2, 1, 0].map((back) => addMonths(`${month}-01`, -back).slice(0, 7));
  const drills: ShowcaseRow[] = [];
  const safety: ShowcaseRow[] = [];
  const missedDrill = new Set(MISSED_DRILLS.map(({ site, monthsAgo }) => {
    const key = months[months.length - 1 - monthsAgo];
    return `${site}|${key}|${drillsForMonth(key).filter((type) => type !== "fire" && type !== "medical_emergency").at(-1)}`;
  }));
  for (const site of [CEDAR, WILLOW]) {
    const lead = site === CEDAR ? alex : james;
    const household = [...team[site].slice(0, 2).map((username) => staff(username).name), ...PEOPLE.filter((row) => row.siteId === site).map((row) => row.name)].join(", ");
    for (const key of months) {
      const extra = (existing.emergency_drills ?? []).filter((row) => row.site_id === site && row.month_key === key).map((row) => row.drill_type as DrillType);
      [...new Set([...drillsForMonth(key), ...extra])].forEach((type, index) => {
        const date = `${key}-${String(2 + index * 3).padStart(2, "0")}`;
        const done = date <= today && !missedDrill.has(`${site}|${key}|${type}`);
        drills.push({
          id: idFor("emergency_drills", { site_id: site, month_key: key, drill_type: type }), agency_id: AGENCY_ID, site_id: site, month_key: key, drill_type: type, date: done ? date : null, time: done ? "14:10" : null, evac_time: done ? "2:15" : null,
          leader_name: done ? lead.name : null, participants: done ? household : "", awake_or_sleep: done ? "awake" : "",
        });
      });
      const checkedOn = `${key}-04` <= today ? `${key}-04` : null;
      safety.push({
        id: idFor("home_safety_reports", { site_id: site, month_key: key }), agency_id: AGENCY_ID, site_id: site, month_key: key,
        lines: blankSafetyLines().map((line) => (checkedOn ? { ...line, dateChecked: checkedOn, location: line.key.includes("faucet") ? "Kitchen" : "Hallway", temp: line.key.includes("faucet") ? "116 F" : "", extra: line.key === "fire_extinguisher" ? "2027-09 / full" : "", checkedBy: lead.name, signature: lead.name } : line)),
      });
    }
  }
  push("emergency_drills", "upsert", drills);
  push("home_safety_reports", "upsert", safety);
  const equipmentOnFile = [...db.adaptiveEquipment, { id: "showcase-reese-shower-chair", agencyId: AGENCY_ID, individualId: person(103), name: "Shower chair", source: "manual" as const, active: true }];
  push("adaptive_equipment", "insert", convert(equipmentOnFile));
  const lastCheckDue = months.filter((key) => monthDueOn(key) < today).at(-1);
  push("equipment_month_logs", "upsert", equipmentOnFile.flatMap((row) => months.map((key) => {
    const equipment = showcaseId(row.id);
    const owner = PEOPLE.find((story) => story.id === row.individualId)!;
    const done = `${key}-04` <= today && !(key === lastCheckDue && UNCHECKED_EQUIPMENT.some((gap) => gap.person === owner.name && gap.name === row.name));
    const checker = owner.siteId === CEDAR ? alex : james;
    return { id: idFor("equipment_month_logs", { equipment_id: equipment, month_key: key }), agency_id: AGENCY_ID, equipment_id: equipment, month_key: key, checked_on: done ? `${key}-04` : null, initials: done ? checker.name.split(" ").map((part) => part[0]).join("") : null, checked_by_user_id: done ? checker.id : null, comments: done ? "In good repair." : "" };
  })));
  push("site_reviews", "upsert", convert(db.siteReviews, { drop: ["updatedAt", "createdAt"] }).map((row) => ({
    ...row, id: idFor("site_reviews", { site_id: row.site_id }), reviewed_on: day(-12),
    lines: (row.lines as ShowcaseRow[]).map((line) => (row.site_id === REVIEW_FINDING.site && line.id === REVIEW_FINDING.line ? { ...line, status: "unsatisfactory", comment: REVIEW_FINDING.comment } : line)),
  })));
  // The homes' own shift hours match the shifts they publish, so each shift owes its own note and no one else's.
  push("site_facts", "upsert", db.sites.map((site) => ({
    site_id: site.id, agency_id: AGENCY_ID,
    facts: { ...((existing.site_facts?.find((row) => row.site_id === site.id)?.facts as ShowcaseRow | undefined) ?? siteFactsFrom(site)), dayShiftStart: "07:00", dayShiftEnd: "15:00", eveningShiftStart: "15:00", eveningShiftEnd: "23:00", overnightShiftStart: "23:00", overnightShiftEnd: "07:00" },
  })), "site_id");
  const checklist = (id: string, site: string, week: string) => ({
    id, agency_id: AGENCY_ID, site_id: site, week_of: week, week_start: addDaysIso(week, 1), due_at: `${addDaysIso(week, 7)}T23:59:00.000Z`, assigned_to_user_id: manager(site).id, assigned_by_user_id: sarah.id, status: "submitted", submitted_at: centralInstant(addDaysIso(week, 6), "15:00"), late: false, late_flagged_at: null,
    items: buildChecklistItems().map((item) => ({ ...item, answer: "Y", note: "" })),
    service_logs: [{ id: showcaseId(`log:${id}`), kind: "direct_care", detail: "Covered a day-program pickup.", staffName: manager(site).name, dateTime: centralInstant(addDaysIso(week, 2), "10:00"), createdAt: centralInstant(addDaysIso(week, 2), "10:15") }],
    attestation: { signedBy: manager(site).name, signedAt: centralInstant(addDaysIso(week, 6), "15:00"), signatureMark: manager(site).name },
  });
  const missedChecklist = (row: ReturnType<typeof checklist>) => ({
    ...row, status: "overdue", submitted_at: null, late: true, late_flagged_at: centralInstant(addDaysIso(row.week_of, 9), "08:00"), items: buildChecklistItems(), service_logs: [], attestation: null,
  });
  // The checklist in hand: its week runs Monday to Sunday, so on a Sunday it is still last Monday's.
  const openWeek = weekOfSundayIso(day(-1));
  const answered = CHECKLIST_PROGRESS.first + CHECKLIST_PROGRESS.perDay * weekdayOf(day(-1));
  const openChecklist = (row: ReturnType<typeof checklist>) => ({
    ...row, status: "open", submitted_at: null, items: row.items.map((item, index) => (index < answered ? item : { ...item, answer: null })), service_logs: [], attestation: null,
  });
  const missed = new Set(MISSED_CHECKLISTS.map(({ site, weeksAgo }) => `${site}|${addDaysIso(thisWeek, -7 * weeksAgo)}`));
  const lists = [CEDAR, WILLOW].flatMap((site) => [...new Set([openWeek, ...Array.from({ length: 8 }, (_, i) => addDaysIso(thisWeek, -7 * (i + 1)))])].map((week) => checklist(idFor("hm_weekly_checklists", { site_id: site, week_of: week }), site, week)));
  const listed = new Set(lists.map((row) => row.id));
  for (const row of existing.hm_weekly_checklists ?? []) {
    if (listed.has(String(row.id)) || row.status === "submitted" || String(row.week_of) >= thisWeek) continue;
    lists.push(checklist(String(row.id), String(row.site_id), String(row.week_of)));
  }
  push("hm_weekly_checklists", "upsert", lists.map((row) => (row.week_of === openWeek ? openChecklist(row) : missed.has(`${row.site_id}|${row.week_of}`) ? missedChecklist(row) : row)));
  push("qa_audits", "insert", convert(db.qaAudits), "agency_id,site_id,year,quarter");
  push("qa_audit_items", "insert", convert(db.qaAuditItems, { rename: { key: "item_key" }, add: { scored_at: at(-20) } }), "audit_id,item_key");
  push("qa_schedules", "insert", convert(db.qaSchedules), "agency_id,site_id");

  /* ---- requirement register ---- */
  const register: ShowcaseRow[] = REQUIREMENTS.map(([id, who, site, title, category, owner, dueIn, soon]) => {
    const late = id in LATE_REQUIREMENTS;
    const inReview = IN_REVIEW_REQUIREMENTS.includes(id);
    const open = soon || late || inReview;
    return {
      id: person(id), agency_id: AGENCY_ID, individual_id: who ? person(who) : null, site_id: site, document_version_id: null, title, category, owner_user_id: staff(owner).id, due_on: day(late ? LATE_REQUIREMENTS[id] : dueIn), frequency: "Annual", source_page: 1,
      status: late ? "overdue" : inReview ? "pending_review" : soon ? "due_soon" : "compliant", evidence_note: open ? "" : "Signed record on file.", completed_at: open ? null : at(-14),
    };
  });
  push("requirement_definitions", "upsert", register);
  const named = new Set(register.map((row) => row.id));
  push("requirement_definitions", "update", (existing.requirement_definitions ?? [])
    .filter((row) => !named.has(row.id) && (["overdue", "expired", "pending_review"].includes(String(row.status)) || String(row.due_on) <= today))
    .map((row) => ({ id: row.id, status: "compliant", due_on: day(180), evidence_note: "Signed record on file.", completed_at: at(-14) })));

  /* ---- published schedule: this week and the next three ---- */
  push("hr_shifts", "insert", Object.keys(cover).flatMap((site) => [...new Set([scheduleFrom, ...Array.from({ length: 28 }, (_, i) => addDaysIso(thisWeek, i))])].flatMap((date) => {
    const people = onShift(site, date);
    return ([["Day shift", people.day, "07:00", "15:00"], ["Evening shift", people.evening, "15:00", "23:00"]] as const).map(([title, member, start, end]) => ({
      id: showcaseId(`shift:${site}:${date}:${start}`), agency_id: AGENCY_ID, site_id: site, staff_id: member.id, title, starts_at: centralInstant(date, start), ends_at: centralInstant(date, end), status: "published", notes: null, created_by: manager(site).id,
    }));
  })));

  // The recurring plan behind that schedule. The first demo patterns name staff who have left.
  push("hr_staffing_patterns", "update", (existing.hr_staffing_patterns ?? []).filter((row) => String(row.notes ?? "").startsWith("DEMO SEED")).map((row) => ({ id: row.id, active: false })));
  push("hr_staffing_patterns", "upsert", Object.entries(cover).flatMap(([site, [first, second, float]]) => ([
    [first, "Day shift", [1, 2, 3, 4, 5], "07:00", "15:00"], [second, "Evening shift", [0, 3, 4, 5, 6], "15:00", "23:00"], [float, "Weekend day shift", [0, 6], "07:00", "15:00"], [float, "Evening shift", [1, 2], "15:00", "23:00"],
  ] as const).map(([username, label, days, start, end]) => ({
    id: showcaseId(`pattern:${site}:${label}:${username}`), agency_id: AGENCY_ID, site_id: site, staff_id: staff(username).id, individual_id: null, shift_label: label, days: [...days], windows: [{ start, end }], weekly_hours: days.length * 8,
    service_tags: ["Residential"], requires_isd_training: false, on_call: false, notes: "Recurring house coverage", effective_from: "2026-08-17", effective_to: null, active: true, created_by: manager(site).id,
  }))));

  /* ---- staff files ---- */
  const roster = SHOWCASE_USERNAMES.map((username) => ({ username: username as string, ...staff(username) }));
  const members = [...roster, ...(input.others ?? []).map((seat) => ({ username: `seat-${seat.id}`, ...seat }))];
  push("staff_certificates", "upsert", members.flatMap((member, index) => ([
    ["CPR & First Aid", 730, 300], ["Level 1 Medication Aide (L1MA)", 730, 500], ["Insulin Administration", 730, 450], ["CPI", 730, member.username === "casey.adams" ? 26 : 380], ["PBS", 730, 410],
    ["Relias Driving Certificate", 365, 240], ["Driver's License", 1460, 600], ["TB Screening", 365, 200],
  ] as const).map(([name, term, current]) => ({ name, term, left: index < roster.length && name === RENEW_SOON[index % RENEW_SOON.length] ? 18 : current })).map(({ name, term, left }) => ({
    // Audit Me looks for these two by the app's own short names; the CPI row keeps the id it was first given.
    id: showcaseId(`certificate:${member.username}:${name === "CPI" ? "Crisis Prevention (CPI)" : name}`), agency_id: AGENCY_ID, user_id: member.id, cert_name: name, issued_on: day(left + index - term), expires_on: day(left + index), entered_by: member.id === sarah.id ? james.id : sarah.id,
  }))));
  const documentIds = STARTER_POLICY_DOCUMENTS.map((doc) => ({ doc, id: idFor("hr_documents", { title: doc.title }) }));
  push("hr_documents", "insert", documentIds.map(({ doc, id }) => ({ id, agency_id: AGENCY_ID, title: doc.title, category: "policy", body: doc.body, requires_ack: true, active: true })));
  push("hr_document_acks", "insert", members.flatMap((member, index) => documentIds.map(({ id }, order) => ({ id: showcaseId(`ack:${member.username}:${id}`), doc_id: id, staff_id: member.id, acked_at: at(-(40 + index * 3 + order)), signature_name: member.name }))), "doc_id,staff_id");
  // No role list means all staff: the team table marks a role left out in red.
  push("hr_readiness_requirements", "upsert", ([
    ["cpr", "CPR & First Aid certification", "certificate", 730, "first-aid-cpr-biennial", ["CPR", "CPR & First Aid"]],
    ["tb", "TB screening", "certificate", 365, null, []],
    ["driver's license", "Valid driver's license", "certificate", null, null, []],
    // Hosted training evidence is named by topic id, so the key is the topic.
    ["chk-5-13", "Abuse, neglect & exploitation training", "training", 365, "abuse-neglect-training-annual", ["chk-5-13"]],
    ["hipaa", "HIPAA & confidentiality acknowledgment", "acknowledgment", 365, null, []],
    ["emergency preparedness", "Emergency preparedness acknowledgment", "acknowledgment", 365, null, []],
  ] as const).map(([key, label, kind, every, dmh, keys]) => ({
    id: idFor("hr_readiness_requirements", { key }), agency_id: AGENCY_ID, key, label, kind, due_every_days: every, required_role_keys: [], active: true, dmh_requirement_id: dmh, dmh_record_keys: [...keys],
  })));
  const binderId = (id: string) => idFor("hr_binders", { staff_id: id });
  push("hr_binders", "insert", members.map((member) => ({ id: binderId(member.id), agency_id: AGENCY_ID, staff_id: member.id, sections: DEFAULT_BINDER_TEMPLATE.sections })));
  const walletItems = DEFAULT_BINDER_TEMPLATE.sections.flatMap((section) => section.items).filter((item) => item.kind === "document");
  push("hr_binder_documents", "insert", members.flatMap((member) => {
    const checker = member.id === sarah.id ? james : sarah;
    return walletItems.map((item) => ({
      id: showcaseId(`binder:${member.username}:${item.key}`), agency_id: AGENCY_ID, binder_id: binderId(member.id), staff_id: member.id, item_key: item.key, file_name: `${item.key}.pdf`, file_size: 84_000, mime_type: "application/pdf", obtained_on: day(-90), status: "verified",
      uploaded_by: member.id, uploaded_by_name: member.name, uploaded_at: at(-88), verified_by: checker.id, verified_by_name: checker.name, verified_at: at(-86),
    }));
  }), "binder_id,item_key");
  push("hr_emergency_contacts", "insert", members.map((member, index) => ({
    id: idFor("hr_emergency_contacts", { staff_id: member.id }), agency_id: AGENCY_ID, staff_id: member.id, contact_name: (STAFF_CONTACTS[member.username] ?? ["Morgan Ellery"])[0], relationship: STAFF_CONTACTS[member.username]?.[1] ?? "Friend", phone: `573-555-01${20 + index}`, updated_by: member.id,
  })));

  /* ---- in-home training: every line signed, then the sheet ---- */
  const template = builtInTemplate(AGENCY_ID);
  const lines: ShowcaseRow[] = [];
  const signoffs: ShowcaseRow[] = [];
  const sheets: ShowcaseRow[] = [];
  members.forEach((member, index) => {
    const home = homeOf(member.username);
    const onFile = (existing.training_requirements ?? []).filter((row) => row.user_id === member.id);
    const seen = new Set(onFile.map((row) => `${row.topic_id}|${row.site_id ?? ""}|${row.individual_id ?? ""}`));
    const wanted = [
      ...siteChecklistTopics().map((topic) => ({ topic, story: null as PersonStory | null })),
      ...PEOPLE.filter((story) => story.siteId === home).flatMap((story) => individualChecklistTopics().map((topic) => ({ topic, story }))),
    ];
    const fresh = wanted.filter(({ topic, story }) => !seen.has(`${topic.id}|${home}|${story?.id ?? ""}`)).map(({ topic, story }) => ({
      id: showcaseId(`line:${member.username}:${topic.id}:${story?.key ?? "site"}`), agency_id: AGENCY_ID, user_id: member.id, topic_id: topic.id, individual_id: story?.id ?? null, site_id: home, source: "checklist", status: "complete",
      title_snapshot: renderTemplateTitle(topic, template, story?.name), template_version: template.version,
    }));
    lines.push(...fresh);
    // Nobody trains or countersigns themselves.
    const trainer = member.id === manager(home).id ? (member.id === sarah.id ? james : sarah) : manager(home);
    const signedDay = -48 - index;
    for (const line of [...fresh, ...onFile.filter((row) => row.status !== "complete" && row.status !== "waived_na")]) {
      signoffs.push({
        id: showcaseId(`signoff:${line.id}`), agency_id: AGENCY_ID, requirement_id: line.id, initials: initials(member.name), signed_on: day(signedDay), na: false, trainer_name: trainer.name, trainer_user_id: trainer.id, signed_by_user_id: member.id, self_training: false,
        method: "hands-on", hours_total: 0.5, hours_with_hm: 0.25, signoff_version: 1, next_due_on: line.topic_id === "chk-5-13" ? day(signedDay + 365) : null,
      });
    }
    for (const site of new Set([home, ...onFile.map((row) => String(row.site_id ?? home))])) {
      sheets.push({
        id: showcaseId(`sheet:${member.username}:${site}`), agency_id: AGENCY_ID, user_id: member.id, site_id: site, staff_signature_name: member.name, staff_signature_mark: member.name, staff_signed_at: at(signedDay + 1), hm_signature_name: trainer.name, hm_signature_mark: trainer.name, hm_signed_at: at(signedDay + 2),
      });
    }
  });
  push("training_requirements", "insert", lines);
  push("training_signoffs", "insert", signoffs, "requirement_id");
  push("training_countersignatures", "insert", sheets, "agency_id,user_id,site_id");

  // The chart's own checklist for each assigned staff member.
  const chartLines = db.trainingChecklists[0].items;
  const sheetFor = (story: PersonStory, member: { id: string; name: string }, on?: ShowcaseRow) => {
    const other = member.id === manager(story.siteId).id ? (member.id === sarah.id ? james : sarah) : manager(story.siteId);
    const source = (on?.items as { id: string; title: string }[] | undefined) ?? chartLines;
    return { items: source.map((line) => ({ ...line, initialedAt: at(-46) })), staff_signed_at: at(-46, "11:00"), staff_signature_name: member.name, staff_signature_mark: member.name, hm_signed_at: at(-45), hm_signature_name: other.name, hm_signature_mark: other.name };
  };
  const chartSheets = existing.training_checklists ?? [];
  push("training_checklists", "update", chartSheets.flatMap((row) => {
    const member = members.find((item) => item.id === row.staff_user_id);
    const story = PEOPLE.find((item) => item.id === row.individual_id);
    return member && story ? [{ id: row.id, ...sheetFor(story, member, row) }] : [];
  }));
  push("training_checklists", "insert", PEOPLE.flatMap((story) => team[story.siteId].map(staff)
    .filter((member) => !chartSheets.some((row) => row.individual_id === story.id && row.staff_user_id === member.id))
    .map((member) => ({ id: showcaseId(`chart-sheet:${story.key}:${member.name}`), agency_id: AGENCY_ID, individual_id: story.id, staff_user_id: member.id, staff_name: member.name, ...sheetFor(story, member) }))));

  /* ---- course catalog ---- */
  push("training_courses", "insert", COURSES.map(([key, title, category, hours, delivery, description]) => ({
    id: showcaseId(`course:${key}`), agency_id: AGENCY_ID, title, description, category, credit_hours: hours, delivery_type: delivery, status: "published", created_by: sarah.id, created_at: at(-100), published_at: at(-99),
  })));
  const assigned = roster.flatMap((member, person_) => COURSES.map((course, index) => ({ member, course, index, open: index >= 7 && (person_ + index) % 2 === 0 })));
  // Refreshed, so a course still to do never slips past its due date between runs.
  push("training_course_assignments", "upsert", assigned.map(({ member, course, index, open }) => ({
    id: showcaseId(`assignment:${member.username}:${course[0]}`), agency_id: AGENCY_ID, course_id: showcaseId(`course:${course[0]}`), user_id: member.id, due_on: open ? day(30 + index) : day(-20), assigned_by: sarah.id, assigned_by_name: sarah.name, assigned_at: at(-98),
  })), "course_id,user_id");
  push("training_course_completions", "insert", assigned.filter((row) => !row.open).map(({ member, course: [key, title, , hours, delivery], index }) => {
    const self = delivery === "self_paced";
    const lead = member.id === james.id ? sarah : james;
    return {
      id: showcaseId(`completion:${member.username}:${key}`), agency_id: AGENCY_ID, course_id: showcaseId(`course:${key}`), user_id: member.id, completed_on: day(-90 + index * 7), course_title: title, delivery_type: delivery, hours_credited: hours, hours_with_hm: delivery === "hm_led" ? hours : 0,
      trainer_user_id: self ? null : lead.id, trainer_name: self ? null : lead.name, attestation: self ? SELF_PACED_ATTESTATION : null, recorded_by: self ? member.id : lead.id, recorded_by_name: self ? member.name : lead.name, recorded_at: at(-90 + index * 7, "16:00"),
    };
  }));

  /* ---- notices the records above have answered ---- */
  push("notifications", "update", (existing.notifications ?? [])
    .filter((row) => !row.read_at && ["consent.missing", "physician_order.overdue"].includes(String(row.type)))
    .map((row) => ({ id: row.id, read_at: now.toISOString() })));

  return { writes, files, asNurse };
}
