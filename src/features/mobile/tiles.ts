/**
 * Mobile shell tiles — the role-filtered home grid.
 *
 * A tile renders ONLY when the signed-in role can actually use the surface
 * behind it; gates reuse the same helpers the desktop app uses, so the grid
 * can never offer a door the API would refuse. Tiles whose module does not
 * exist on main (Time Off) are deliberately absent rather
 * than dead links.
 *
 * There is deliberately no separate "Shift Notes" tile: in ComplyRer's
 * model a shift note IS an ISP data entry (the ISP flow saves through
 * saveShiftNote), so ISP Data is the single door for both reading and
 * writing a home's shift notes on mobile.
 *
 * There is likewise no separate "Medications" or "Med Count" tile
 * (founder directive, 2026-10-31: medications live UNDER Health on
 * mobile). The Health tile is the single door: the Health surface
 * carries a first-class Medications section (shown only to roles
 * passing canSeeMeds) that opens the MAR — passes, med orders, and
 * the per-medication supply countdowns managers reset on a refill.
 */
import { canSeeShiftNotes } from "../../data/permissions";
import { fieldLogAccess } from "./fieldLogs";

export type MobileTileId =
  | "ispData"
  | "health"
  | "quickLog"
  | "eventReports"
  | "messages"
  | "scheduling"
  | "timeClock"
  | "myHub"
  | "myTasks"
  | "individuals"
  | "staff"
  | "appointments"
  | "checklists"
  | "houseCard"
  | "reports"
  | "documents"
  | "binderBoard"
  | "qaReview"
  | "pcspReviews"
  | "signatureSheets";

export interface MobileTile {
  id: MobileTileId;
  label: string;
  hint: string;
}

export interface MobileTileContext {
  roleKey: string;
  permissions: Record<string, boolean>;
  /** App's pageVisible(session, page) — the desktop page gate. */
  canPage: (page: string) => boolean;
}

const TILE_DEFS: {
  id: MobileTileId;
  label: string;
  hint: string;
  visible: (ctx: MobileTileContext) => boolean;
}[] = [
  {
    id: "ispData",
    label: "ISP Data",
    hint: "Collect data on plan tasks",
    visible: (ctx) => canSeeShiftNotes(ctx.roleKey),
  },
  {
    // HEALTH: the day-to-day trackers (intake, elimination, vitals,
    // weight, glucose, skin, seizures, menses) as a phone view over the chart's
    // health-entry store — and, under the same door, the Medications
    // section that opens the MAR (that section follows its own gate,
    // canSeeMeds, inside the Health surface). The tile gate mirrors
    // canViewHealthTrack in data/healthTrack (chart read access:
    // individuals.view, and never HR); recording inside follows the
    // chart's health.record permission, so view-only roles such as
    // auditors see statuses with no log actions.
    id: "health",
    label: "Health",
    hint: "Medications, vitals, intake & more",
    visible: (ctx) =>
      ctx.permissions["individuals.view"] === true && ctx.roleKey !== "hr",
  },
  {
    // QUICK LOG: one door for the field logs — health trackers, menu
    // records, mileage, drills, incident (GER) reports — and the
    // expenditure trackers (house card, personal spending). The gate
    // is "can record in at least one domain, or can view health, or
    // can view either money tracker," computed from the same helpers
    // and permission keys the desktop surfaces use (fieldLogAccess),
    // so the tile never offers a door the API would refuse. A
    // view-only user (an auditor, say) gets the tile with the read
    // surfaces their flags allow — health statuses, filed GERs, the
    // money views — and no recording door.
    id: "quickLog",
    label: "Quick log",
    hint: "Menu, mileage, drills & incidents",
    visible: (ctx) => fieldLogAccess(ctx.roleKey, ctx.permissions).any,
  },
  {
    // T789: event reports were only inside Quick log. Same gate as the
    // desktop's Event reports tab and page (canViewGerReports).
    id: "eventReports",
    label: "Event Reports",
    hint: "Incident reports for this home",
    visible: (ctx) => ctx.canPage("Event report"),
  },
  {
    // MESSAGES: staff-to-staff conversations. The gate restates
    // canUseMessaging (data/permissions) — the exact rule the desktop
    // page gate (pageVisible → "Messages") and both API layers enforce:
    // the messages.use permission AND never the auditor role. The role
    // half is deliberate defense in depth (PR #121): messaging is staff
    // communication, not a compliance record surface, so even if the
    // permission is mistakenly granted on the auditor template, no tile
    // renders and the view stays unreachable. (Checked against the
    // session's complete permission map, like the health tile above.)
    id: "messages",
    label: "Messages",
    hint: "Conversations with staff",
    visible: (ctx) =>
      ctx.roleKey !== "auditor" && ctx.permissions["messages.use"] === true,
  },
  {
    // SCHEDULING: the manager's week coverage board with the engine's
    // per-shift accountability lines. The gate is the desktop page gate
    // itself (pageVisible "Scheduling": house managers, program
    // managers, agency administrators — DSPs, nurses, and auditors
    // never see it). Site scope inside follows the desktop page:
    // sitesVisibleTo (an HM's own houses; PM/admin every house).
    id: "scheduling",
    label: "Scheduling",
    hint: "Week coverage & accountability",
    visible: (ctx) => ctx.canPage("Scheduling"),
  },
  {
    id: "timeClock",
    label: "Time Clock",
    hint: "Shifts, punches and time off",
    visible: (ctx) => ctx.permissions["hub.access"] === true,
  },
  {
    // MY HUB (Phase 4b): the employee's self-service hub in the shell —
    // my compliance detail, time off, my New Hire Binder (with phone
    // uploads), my performance file, and documents with acknowledgment
    // signing. The gate is the desktop Employee Hub page's own gate
    // (hub.access — the same permission the Time Clock tile uses; that
    // tile still opens the full desktop hub for punches/schedule and
    // the manager tabs). Inside, sections follow the desktop hub's
    // rules — auditors are excluded from Time Off, exactly as there.
    id: "myHub",
    label: "My Hub",
    hint: "Time off, binder, documents & more",
    visible: (ctx) => ctx.permissions["hub.access"] === true,
  },
  {
    id: "myTasks",
    label: "My Tasks",
    hint: "What is due for you",
    visible: () => true,
  },
  {
    id: "individuals",
    label: "Individuals",
    hint: "People at this home",
    visible: (ctx) => ctx.permissions["individuals.view"] === true,
  },
  {
    // T718: the Staff page was only in the side menu on a phone. Same page
    // gate as the desktop; what a person can change there is decided on it.
    id: "staff",
    label: "Staff",
    hint: "Team list and account status",
    visible: (ctx) => ctx.canPage("Staff"),
  },
  {
    id: "appointments",
    label: "Appointments",
    hint: "Visits and follow-ups",
    visible: (ctx) => ctx.canPage("Appointments"),
  },
  {
    // T551: a PM (who oversees checklists rather than filling one in)
    // gets the same door — it opens Checklist assignments, the status
    // board with answered/total and the in-app answers viewer.
    id: "checklists",
    label: "Checklists",
    hint: "Weekly house checklist",
    visible: (ctx) =>
      ctx.canPage("Weekly checklist") || ctx.canPage("Checklist assignments"),
  },
  {
    // HOUSE CARD: daily recording is phone-first, so the home's petty
    // cash ledger gets a tile. The gate is the desktop page gate itself
    // (role list: DSP/HM record, PM/admin reach every home, auditors
    // read; nurses never see it).
    id: "houseCard",
    label: "House Card",
    hint: "Log house card spending",
    visible: (ctx) => ctx.canPage("House Card"),
  },
  {
    // REPORT LIBRARY (Phase 4b): the manager read/run surface. The
    // gate is the desktop page gate itself (pageVisible "Report
    // Library" — the REPORT_LIBRARY_ROLES list: administrator,
    // PM, HM, nurse, auditor; DSP and HR never see
    // it). Inside, each entry keeps its own per-report role list via
    // reportsForRole, exactly as the desktop page filters.
    id: "reports",
    label: "Report Library",
    hint: "Run and print reports",
    visible: (ctx) => ctx.canPage("Report Library"),
  },
  {
    // T692: the agency's document records (PCSPs, orders, versions, with
    // Preview, Print and Download). My Hub's Documents is a different
    // thing, the HR policies, so the hint says which this one is.
    id: "documents",
    label: "Documents",
    hint: "PCSPs, orders and records on file",
    visible: (ctx) => ctx.canPage("Documents"),
  },
  {
    // T692: the staff file board. Same gate as the Employee Hub's Binder
    // Board tab, which this opens.
    id: "binderBoard",
    label: "Binder Board",
    hint: "Staff files: what is in and missing",
    visible: (ctx) =>
      ctx.permissions["hub.access"] === true &&
      (ctx.permissions["hub.view_team"] === true ||
        ["hr", "administrator", "auditor"].includes(ctx.roleKey)),
  },
  {
    // QA REVIEW (Phase 4b): read-first audits for the picked home. The
    // gate is the desktop page gate itself (pageVisible "QA Review":
    // qa.audit / qa.dispute / qa.schedule / audit.read permissions).
    // Scoring and photo disputes stay on the desktop page; the one
    // action inside is the auditor's finalize-with-signature.
    id: "qaReview",
    label: "QA Review",
    hint: "Quarterly audits for this home",
    visible: (ctx) => ctx.canPage("QA Review"),
  },
  {
    // F-541-1: the two PCSP pages had no door on a phone. Each follows its
    // own desktop page gate (documents.review; sign_own / manage / audit).
    id: "pcspReviews",
    label: "PCSP reviews",
    hint: "Check what was read from an uploaded plan",
    visible: (ctx) => ctx.canPage("Extraction review"),
  },
  {
    id: "signatureSheets",
    label: "Signature sheets",
    hint: "Read a PCSP, sign it, see who has signed",
    visible: (ctx) => ctx.canPage("Acknowledgments"),
  },
];

/** Tiles for this user, in daily-driver order (DSP/HM first). */
export function mobileTiles(ctx: MobileTileContext): MobileTile[] {
  return TILE_DEFS.filter((tile) => tile.visible(ctx)).map(
    ({ id, label, hint }) => ({ id, label, hint }),
  );
}

/**
 * The page the Checklists tile opens: the house manager's own Weekly
 * checklist when the person can fill one in, otherwise the PM's
 * Checklist assignments board (T551).
 */
export function checklistsTilePage(canPage: (page: string) => boolean): string {
  return canPage("Weekly checklist") ? "Weekly checklist" : "Checklist assignments";
}
