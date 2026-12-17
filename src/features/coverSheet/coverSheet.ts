/**
 * T263 — Applicant Cover Sheet + Background Authorization (Joshua,
 * 2026-12-13): one shared document, three role-scoped sections filled in
 * order. The data layer (supabase/migrations/20261213160000) owns every rule
 * that matters — who may write which section, the lock, the state order, the
 * SSN protection. This module is the client's pure half: the document's
 * shape as the RPCs return it, labels, the state ladder, the FCSR clock, and
 * the printable (pure white, the paper layout).
 */
import { brandedPrintHtml, type PrintHtmlBrand } from "../../data/printHtml";

export type CoverSheetState =
  | "created"
  | "hr_prefilled"
  | "manager_completed"
  | "candidate_signed"
  | "complete";

/** The ladder, in order. The database refuses any skip. */
export const COVER_SHEET_STATES: CoverSheetState[] = [
  "created",
  "hr_prefilled",
  "manager_completed",
  "candidate_signed",
  "complete",
];

export const COVER_SHEET_STATE_LABELS: Record<CoverSheetState, string> = {
  created: "Created",
  hr_prefilled: "HR prefilled",
  manager_completed: "Manager completed",
  candidate_signed: "Candidate signed",
  complete: "Complete",
};

/** Who the document is waiting on, in plain words, for the tracking view. */
export const COVER_SHEET_NEXT_STEP: Record<CoverSheetState, string> = {
  created: "Waiting on HR — Section 1",
  hr_prefilled: "Waiting on the hiring manager — Section 2",
  manager_completed: "Waiting on the candidate — Section 3",
  candidate_signed: "Filing",
  complete: "Filed to the candidate record",
};

export function coverSheetStateIndex(state: CoverSheetState): number {
  return COVER_SHEET_STATES.indexOf(state);
}

/** The section a state hands the pen to (null once signed). */
export function editableSection(state: CoverSheetState): 1 | 2 | 3 | null {
  if (state === "created") return 1;
  if (state === "hr_prefilled") return 2;
  if (state === "manager_completed") return 3;
  return null;
}

export type EmploymentType = "full_time" | "part_time" | "lsp" | "host_home_relief" | "wp" | "prn";

/** The paper's "Circle One" row, in its order. */
export const EMPLOYMENT_TYPES: Array<{ value: EmploymentType; label: string }> = [
  { value: "full_time", label: "Full Time" },
  { value: "part_time", label: "Part Time" },
  { value: "lsp", label: "Location Specific Personnel (LSP)" },
  { value: "host_home_relief", label: "Host Home Relief" },
  { value: "wp", label: "WP" },
  { value: "prn", label: "PRN" },
];

export function employmentTypeLabel(value: string | null | undefined): string {
  return EMPLOYMENT_TYPES.find((t) => t.value === value)?.label ?? "";
}

export interface CoverSheetDisclosure {
  version: string;
  versionLabel: string;
  title: string;
  paragraphs: string[];
}

export interface CoverSheetSection1 {
  rateOfPay: string | number | null;
  workLocation: string | null;
  scheduleDetails: string | null;
  employmentType: EmploymentType | null;
  startDate: string | null;
  managerId: string | null;
  managerName: string | null;
  locked: boolean;
  lockedAt?: string | null;
}

export interface CoverSheetSection2 {
  hiringManagerName: string | null;
  interviewDate: string | null;
  metIndividualsAt: string | null;
  metIndividualsOn: string | null;
  locked: boolean;
  lockedAt?: string | null;
}

/**
 * Section 3 as each audience receives it. HR gets masked protected values;
 * the manager gets `protected: true` and no address — unless they hold
 * hr.reveal_cover_sheet_values right now (T451: role default or an active
 * per-person grant, private.can_reveal_cover_sheet_values), in which case the
 * data layer sends `protected: false` with the same masked values HR gets
 * (still no address); the candidate gets only
 * "on file" flags. No document payload ever carries a full SSN, date of
 * birth or license number — T425 / D58: a holder of
 * hr.reveal_cover_sheet_values reads ONE value at a time through
 * public.cover_sheet_reveal (logged), held outside the document.
 */
export interface CoverSheetSection3 {
  lastName: string | null;
  firstName: string | null;
  middleName: string | null;
  otherNames: string | null;
  address?: string | null;
  cityStateZip?: string | null;
  dlState?: string | null;
  ssnMasked?: string | null;
  ssnLast4?: string | null;
  dobMasked?: string | null;
  dlNumberMasked?: string | null;
  ssnOnFile?: boolean;
  dobOnFile?: boolean;
  dlNumberOnFile?: boolean;
  protected?: boolean;
  signaturePng?: string | null;
  signedAt?: string | null;
  sealValid?: boolean | null;
  signed: boolean;
  signedOn: string | null;
  locked: boolean;
}

export interface CoverSheetEvent {
  event: string;
  section: number | null;
  reason: string | null;
  actorName: string;
  fromState: CoverSheetState | null;
  toState: CoverSheetState | null;
  metadata: Record<string, unknown>;
  at: string;
}

export interface CoverSheetDocument {
  id: string;
  candidateId: string | null;
  employeeId?: string | null;
  agencyName: string | null;
  candidateName: string | null;
  position: string | null;
  state: CoverSheetState;
  section1: CoverSheetSection1;
  section2: CoverSheetSection2;
  section3: CoverSheetSection3;
  disclosure: CoverSheetDisclosure;
  completedAt: string | null;
  fcsrClockStartedOn: string | null;
  link?: {
    sentAt: string | null;
    expiresAt: string | null;
    revokedAt: string | null;
    openedAt: string | null;
    live: boolean;
  } | null;
  events?: CoverSheetEvent[] | null;
  canSign?: boolean;
  updatedAt: string;
}

/** One row of HR's tracking view (no Section 3 values at all). */
export interface CoverSheetListRow {
  id: string;
  candidateId: string | null;
  employeeId: string | null;
  candidateName: string | null;
  position: string | null;
  state: CoverSheetState;
  managerName: string | null;
  startDate: string | null;
  employmentType: EmploymentType | null;
  linkLive: boolean;
  linkExpiresAt: string | null;
  signedOn: string | null;
  completedAt: string | null;
  fcsrClockStartedOn: string | null;
  updatedAt: string;
}

export interface ManagerCoverSheetRow {
  id: string;
  candidateName: string | null;
  position: string | null;
  state: CoverSheetState;
  updatedAt: string;
  yourTurn: boolean;
}

export interface CoverSheetManagerOption {
  id: string;
  name: string | null;
  roleKey: string;
}

/* ------------------------------------------------------------------ */
/* Links                                                               */
/* ------------------------------------------------------------------ */

export function coverSheetToken(hash: string): string | undefined {
  return /^#\/cover-sheet\/([0-9a-f]{64})$/.exec(hash)?.[1];
}

export function coverSheetUrl(token: string, origin: string): string {
  return `${origin}/#/cover-sheet/${token}`;
}

/* ------------------------------------------------------------------ */
/* FCSR screening clock                                                */
/* ------------------------------------------------------------------ */

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * The FCSR screening clock starts on the authorization's signature date.
 * Returns the days elapsed (signature day = day 0) and a display line, or
 * null before the candidate has signed.
 */
export function fcsrClock(
  startedOn: string | null | undefined,
  today: string,
): { days: number; label: string } | null {
  if (!startedOn) return null;
  const days = Math.max(0, dayNumber(today) - dayNumber(startedOn));
  const label =
    days === 0
      ? `FCSR screening clock started today (${shortDate(startedOn)})`
      : `FCSR screening clock: day ${days} since authorization signed ${shortDate(startedOn)}`;
  return { days, label };
}

/* ------------------------------------------------------------------ */
/* Display helpers                                                     */
/* ------------------------------------------------------------------ */

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** MM/DD/YYYY, as the paper prints dates. */
export function paperDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${m}/${d}/${y}` : iso;
}

/** T425 / D58: the protected values the eye control can reveal (public.cover_sheet_reveal's p_field). */
export type CoverSheetRevealField = "ssn" | "dob" | "dl_number";

/** A revealed value as the screen shows it: SSN ###-##-####, date of birth MM/DD/YYYY. */
export function formatRevealedValue(field: CoverSheetRevealField, value: string): string {
  if (field === "ssn" && /^\d{9}$/.test(value)) return `${value.slice(0, 3)}-${value.slice(3, 5)}-${value.slice(5)}`;
  if (field === "dob") return paperDate(value);
  return value;
}

export function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : String(value);
}

/** The applicant name the paper asks for ("As listed on Application – no nickname"). */
export function applicantName(doc: Pick<CoverSheetDocument, "candidateName" | "section3">): string {
  const s3 = doc.section3;
  const legal = [s3.firstName, s3.middleName, s3.lastName].filter(Boolean).join(" ");
  return legal || doc.candidateName || "";
}

/* ------------------------------------------------------------------ */
/* Client-side checks (the database repeats every one)                 */
/* ------------------------------------------------------------------ */

/** Mirrors private.cover_sheet_valid_ssn: nine digits, not an unissued range. */
export function isPlausibleSsn(input: string): boolean {
  const digits = input.replace(/[\s-]/g, "");
  if (!/^\d{9}$/.test(digits)) return false;
  const area = digits.slice(0, 3);
  return area !== "000" && area !== "666" && digits[0] !== "9" && digits.slice(3, 5) !== "00" && digits.slice(5) !== "0000";
}

/** What Section 1 still needs before HR can submit it. */
export function section1Missing(s1: Partial<CoverSheetSection1>): string[] {
  const missing: string[] = [];
  if (!s1.rateOfPay && s1.rateOfPay !== 0) missing.push("rate of pay");
  if (!s1.workLocation?.trim()) missing.push("work location");
  if (!s1.scheduleDetails?.trim()) missing.push("schedule details");
  if (!s1.employmentType) missing.push("employment type");
  if (!s1.startDate) missing.push("start date");
  if (!s1.managerId) missing.push("hiring manager");
  return missing;
}

export function section2Missing(s2: Partial<CoverSheetSection2>): string[] {
  const missing: string[] = [];
  if (!s2.hiringManagerName?.trim()) missing.push("hiring DPM / House Manager name");
  if (!s2.interviewDate) missing.push("interview date");
  if (!s2.metIndividualsAt?.trim()) missing.push("where the applicant met the individuals supported");
  if (!s2.metIndividualsOn) missing.push("when they met");
  return missing;
}

/* ------------------------------------------------------------------ */
/* The printable: pure white, the paper's layout                       */
/* ------------------------------------------------------------------ */

function esc(value: string | null | undefined): string {
  return (value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function line(label: string, value: string | null | undefined): string {
  return `<p class="cs-line"><span class="cs-label">${esc(label)}</span> <span class="cs-value">${esc(value) || "&nbsp;"}</span></p>`;
}

/**
 * The completed document as print HTML, substantively the paper layout:
 * cover sheet (selected-applicant block, schedule, rate, the Circle One row),
 * then the Background Check Disclosure and Authorization in full with the
 * applicant information and signature. Pure white like the original.
 * Protected values print masked — the same values HR's screen shows; the
 * full SSN, date of birth and license number never reach the browser.
 */
export function coverSheetPrintHtml(doc: CoverSheetDocument, brand: PrintHtmlBrand): string {
  const s1 = doc.section1;
  const s2 = doc.section2;
  const s3 = doc.section3;
  const agency = doc.agencyName ?? brand.agencyName;
  const circle = EMPLOYMENT_TYPES.map(
    (t) =>
      `<span class="cs-choice${s1.employmentType === t.value ? " cs-choice-on" : ""}">${
        s1.employmentType === t.value ? "&#9679;" : "&#9675;"
      } ${esc(t.label)}</span>`,
  ).join("");
  const signature = s3.signaturePng && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s3.signaturePng)
    ? `<img class="cs-signature" src="${s3.signaturePng}" alt="Applicant signature">`
    : "&nbsp;";
  const bodyHtml = `
<section class="cs-page">
  <h1 class="cs-agency">${esc(agency)}</h1>
  <p class="cs-center">Only submit this completed Applicant Cover Sheet, Background Authorization, FCSR Request Form, and any Pay Increase Approvals. HR will attach to the original Application.</p>
  <h2>Applicant Cover Sheet</h2>
  <p>If selecting this individual for a position, after the interview please proceed to the following.</p>
  <p class="cs-strong">Managers: provide a Requirements Sheet to the selected applicant.</p>
  <p class="cs-strong">All requirements must be presented to HR on the day of orientation, for verification.</p>
  <p>HR will coordinate orientation date and time after receiving this cover sheet.</p>
  ${line("Applicant Name (As listed on Application – no nickname):", applicantName(doc))}
  <p>&#9745; Background and Authorization form</p>
  <p>FCSR Background Request form is attached. (Offers are tentative until backgrounds are returned in good standing)</p>
  ${line("Applicant met with individuals supported at:", s2.metIndividualsAt)}
  ${line("on:", paperDate(s2.metIndividualsOn))}
  <h3>Selected</h3>
  ${line("Hiring DPM/ House Manager Name:", s2.hiringManagerName)}
  ${line("Interview Date:", paperDate(s2.interviewDate))}
  ${line("Start Date (HR will contact Applicant for scheduling):", paperDate(s1.startDate))}
  ${line("Work Location (House Name or Day Program Name):", s1.workLocation)}
  <h3>Schedule</h3>
  ${line("Details:", s1.scheduleDetails)}
  ${line("Rate of Pay: $", money(s1.rateOfPay))}
  <p class="cs-circle"><span class="cs-label">Circle One:</span> ${circle}</p>
  <p class="cs-reminder"><strong>Reminder:</strong> If a Class E Driver’s License is required for the position, please inform the applicant that this must be completed after finalizing an offer.</p>
</section>
<section class="cs-page cs-break">
  <h1 class="cs-agency">${esc(agency)}</h1>
  <h2>${esc(doc.disclosure.title)}</h2>
  ${doc.disclosure.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n  ")}
  <h3>Applicant Information (All sections must be completed in its entirety.)</h3>
  ${line("Last Name:", s3.lastName)}
  ${line("First Name:", s3.firstName)}
  ${line("Middle:", s3.middleName)}
  ${line("Maiden/Other Names (If Applicable):", s3.otherNames)}
  ${line("Address:", s3.address)}
  ${line("City, State, Zip:", s3.cityStateZip)}
  ${line("Social Security Number:", s3.ssnMasked)}
  ${line("Driver’s License State (i.e. MO):", s3.dlState)}
  ${line("Driver’s License Number:", s3.dlNumberMasked)}
  ${line("DOB (MM/DD/YYYY):", s3.dobMasked)}
  <p class="cs-line"><span class="cs-label">Signature:</span> <span class="cs-value cs-sign">${signature}</span></p>
  ${line("Date of Signature:", paperDate(s3.signedOn))}
  <p class="cs-note">Social Security number, date of birth and driver’s license number are stored encrypted and print masked. Signed electronically through a secure one-time link${
    s3.signedAt ? ` on ${esc(new Date(s3.signedAt).toISOString())}` : ""
  }${s3.sealValid === true ? "; the signature seal verifies against the stored record" : ""}.</p>
  <p class="cs-version">${esc(doc.disclosure.versionLabel)}</p>
</section>`;
  return brandedPrintHtml({
    brand,
    title: `Applicant cover sheet — ${applicantName(doc) || "candidate"}`,
    styles: [
      "html,body{background:#fff}",
      "body{font-size:12.5px;line-height:1.45}",
      ".cs-page{max-width:760px;margin:0 auto}",
      ".cs-break{break-before:page;page-break-before:always}",
      ".cs-agency{font-size:15px;text-align:center;margin:0 0 6px}",
      ".cs-center{text-align:center;font-size:11.5px}",
      "h2{font-size:15px;text-transform:uppercase;margin:14px 0 6px}",
      "h3{font-size:13px;text-transform:uppercase;letter-spacing:.2em;margin:14px 0 4px}",
      ".cs-strong{font-weight:700;text-transform:uppercase}",
      ".cs-line{display:flex;gap:6px;align-items:flex-end;margin:6px 0}",
      ".cs-label{white-space:nowrap}",
      ".cs-value{flex:1;border-bottom:1px solid #111;min-height:1.3em;padding:0 4px}",
      ".cs-circle{display:flex;flex-wrap:wrap;gap:10px;align-items:center}",
      ".cs-choice{border:1px solid #999;border-radius:12px;padding:1px 8px}",
      ".cs-choice-on{border:2px solid #111;font-weight:700}",
      ".cs-reminder{margin-top:14px}",
      ".cs-signature{height:52px;max-width:280px;object-fit:contain;display:block}",
      ".cs-sign{min-height:56px}",
      ".cs-note{font-size:10.5px;color:#444;margin-top:12px}",
      ".cs-version{text-align:right;font-size:10.5px}",
    ].join(""),
    bodyHtml,
  });
}
