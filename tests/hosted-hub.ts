import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { createServer, type Plugin } from "vite";
import { completedDoc } from "../src/features/coverSheet/coverSheet.fixtures";
import type { CoverSheetDocument } from "../src/features/coverSheet/coverSheet";
import type { Page } from "./fixtures";

/**
 * Candidates and Cover sheets exist only on the hosted workspace: their tabs
 * are left out of the hub when Supabase is not set up, so the shared demo
 * build can never open them (a sweep of its addresses shows My Schedule).
 *
 * This serves the same source with one change: those two folders are told
 * Supabase is set up and get a client for a stand-in address. Sign-in, the
 * phone shell, the hub and every other store stay the demo's.
 */
const BACKEND = "https://hosted-hub.invalid";
const VIRTUAL = "\0hosted-hub-data";

const hostedPanels = (): Plugin => ({
  name: "hosted-hub-panels",
  enforce: "pre",
  resolveId: (source, importer) =>
    source === "../../data" && /src\/features\/(candidates|coverSheet)\//.test(importer ?? "") ? VIRTUAL : null,
  load: (id) => id === VIRTUAL
    ? `import { createClient } from "@supabase/supabase-js";
       export * from ${JSON.stringify(resolve("src/data/index.ts"))};
       const client = createClient(${JSON.stringify(BACKEND)}, "stand-in-key", { auth: { persistSession: false } });
       export const isSupabaseConfigured = () => true;
       export const createSupabaseBrowserClient = () => client;`
    : null,
});

export async function serveHostedHub(port = 0) {
  Object.assign(process.env, { VITE_SUPABASE_URL: "", VITE_SUPABASE_ANON_KEY: "", VITE_DEMO_MODE: "1" });
  const server = await createServer({
    plugins: [hostedPanels()], server: { host: "127.0.0.1", port, hmr: false }, logLevel: "error",
  });
  await server.listen();
  return { origin: `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`, close: () => server.close() };
}

/** Long, real-looking, made-up names: a short one hides a crushed column. */
export const LONG_NAME = "Christopher Weatherington";
const EMAIL = "christopher.weatherington@example.com";
const POSITION = "Direct Support Professional, overnight";
const LATER = "2026-09-19T17:00:00Z";
const EARLIER = "2026-09-08T15:00:00Z";
const APPLICATION = "app-1";

const row = (id: string, more: object) => ({
  id, expires_at: LATER, submitted_at: null, follow_up: false, revoked_at: null, status: null,
  candidate_name: null, position: null, ...more,
});
const record = (id: string, more: object) =>
  row(id, { invited_name: LONG_NAME, invited_email: EMAIL, invited_position: POSITION, ...more });
const application = (id: string, status: string, more: object = {}) =>
  row(id, { status, submitted_at: EARLIER, candidate_name: LONG_NAME, position: POSITION, email: EMAIL,
    invited_name: LONG_NAME, documents: ["resume"], fields: { resume: "required", cpr_certificate: "required" }, ...more });

const CANDIDATES = [
  record("rec-1", { pipeline: "interview_passed" }),
  record("rec-2", { pipeline: "link_sent", link_sent_at: EARLIER }),
  record("rec-3", { pipeline: "link_sent", link_sent_at: EARLIER, expires_at: EARLIER }),
  application(APPLICATION, "review"),
  application("app-2", "hired"),
  row("req-1", { follow_up: true, candidate_name: LONG_NAME, application_id: APPLICATION, issued_at: EARLIER,
    request_fields: { cpr_certificate: "required", education_certificate: "optional" } }),
  // T809: revoked application links and revoked request links, side by side.
  record("rec-4", { pipeline: "link_sent", link_sent_at: EARLIER, revoked_at: EARLIER }),
  record("rec-5", { pipeline: "link_sent", link_sent_at: EARLIER, revoked_at: EARLIER }),
  row("req-2", { follow_up: true, candidate_name: LONG_NAME, application_id: "app-2", issued_at: EARLIER, revoked_at: EARLIER,
    request_fields: { cpr_certificate: "required" } }),
  row("req-3", { follow_up: true, candidate_name: LONG_NAME, application_id: "app-2", issued_at: EARLIER, revoked_at: EARLIER,
    request_fields: { education_certificate: "required" } }),
];
const upload = (fileName: string) => ({ contentType: "application/pdf", fileName });
const DETAIL = {
  answers: { name: LONG_NAME, email: EMAIL, phone: "573-555-0142", position: POSITION,
    availability: "Evenings and overnights, including weekends", education: "Hickman High School, 2015" },
  consent_text: null, status: "review",
  documents: ["resume", "additional_documents", "drivers_license"],
  fields: { resume: "required", cpr_certificate: "required" },
  notes: [{ note: "Asked about overnight availability.", actor: "Reviewer", at: EARLIER }],
  upload_meta: {
    resume: upload("christopher_weatherington_resume_2026_final.pdf"),
    drivers_license: upload("license.pdf"),
    additional_documents: { files: [{ name: "reference_letter_from_previous_supervisor.pdf", contentType: "application/pdf", size: 9 }] },
  },
};
const onboarding = { status: "partial", remaining: 2, total: 9 };
const EMPLOYEES = [
  { employeeId: "emp-1", applicationId: "app-2", name: LONG_NAME, username: "c.weatherington", roleKey: "dsp",
    activatedAt: EARLIER, expiresAt: LATER, revoked: false, onboarding },
  { employeeId: "emp-2", applicationId: null, name: "Alexandria Montgomery", username: "a.montgomery", roleKey: "dsp",
    activatedAt: null, expiresAt: LATER, revoked: false, onboarding: { status: "hired", remaining: 9, total: 9 } },
];
const requirement = (key: string, label: string, more: object = {}) =>
  ({ key, label, satisfied: false, reason: null, exceptionAt: null, ...more });
const ONBOARDING = { ...onboarding, items: [
  requirement("training:cpr", "CPR and First Aid certification"),
  requirement("training:cpi", "Crisis Prevention Institute training", { reason: "Class is booked for October.", exceptionAt: EARLIER }),
] };

const open1 = { rateOfPay: "16.50", workLocation: "Cedar House", scheduleDetails: null, employmentType: null,
  startDate: null, managerId: null, managerName: null, locked: false };
const open2 = { hiringManagerName: null, interviewDate: null, metIndividualsAt: null, metIndividualsOn: null, locked: false };
const open3 = { lastName: null, firstName: null, middleName: null, otherNames: null, signed: false, signedOn: null, locked: false };
const who = { candidateName: LONG_NAME, position: POSITION };
const events = [{ event: "section1_submitted", section: 1, reason: null, actorName: LONG_NAME,
  fromState: "created", toState: "hr_prefilled", metadata: {}, at: EARLIER }] as CoverSheetDocument["events"];
const done = completedDoc();
/** One sheet at each step a phone can open, newest first. */
export const SHEETS: Record<string, CoverSheetDocument> = {
  created: completedDoc({ ...who, id: "created", state: "created", section1: open1, section2: open2, section3: open3, completedAt: null }),
  hr_prefilled: completedDoc({ ...who, id: "hr_prefilled", state: "hr_prefilled", section2: open2, section3: open3, completedAt: null }),
  manager_completed: completedDoc({ ...who, id: "manager_completed", state: "manager_completed", section3: open3, completedAt: null, events,
    link: { sentAt: EARLIER, expiresAt: LATER, revokedAt: null, openedAt: null, live: true } }),
  complete: completedDoc({ ...who, id: "complete", events,
    section3: { ...done.section3, address: "1482 Whispering Meadows Boulevard, Apartment 12" } }),
};
const sheetRows = Object.values(SHEETS).map((doc) => ({
  id: doc.id, candidateId: null, employeeId: null, ...who, state: doc.state, managerName: doc.section1.managerName,
  startDate: doc.section1.startDate, employmentType: null, linkLive: Boolean(doc.link?.live), linkExpiresAt: LATER,
  signedOn: null, completedAt: doc.completedAt, fcsrClockStartedOn: doc.state === "complete" ? "2026-09-10" : null,
  updatedAt: EARLIER, yourTurn: doc.state === "hr_prefilled",
}));

/** Answers the panels' calls with the rows above. Anything unexpected fails the test. */
export async function answerHostedHub(page: Page) {
  const unexpected: string[] = [];
  await page.route(`${BACKEND}/**`, async (route) => {
    const request = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const rpc = new URL(request.url()).pathname.split("/").pop()!;
    const { p_action: action = "", p_id: id = "" } = (request.postDataJSON() ?? {}) as { p_action?: string; p_id?: string };
    const answers: Record<string, () => unknown> = {
      "candidate_intake_manage list": () => CANDIDATES,
      "candidate_intake_manage detail": () => id === "app-2" ? { ...DETAIL, status: "hired" } : DETAIL,
      "candidate_intake_manage issue_link": () => ({ token: "1a9f".repeat(16) }),
      "employee_activation_status ": () => EMPLOYEES,
      "employee_onboarding ": () => ONBOARDING,
      "cover_sheet_manage list": () => sheetRows,
      "cover_sheet_manage managers": () => [{ id: "mgr-1", name: LONG_NAME, roleKey: "house_manager" }],
      "cover_sheet_manage detail": () => SHEETS[id],
      "cover_sheet_manager list": () => sheetRows,
      "cover_sheet_manager detail": () => SHEETS[id],
    };
    const answer = answers[`${rpc} ${action}`];
    if (!answer) unexpected.push(`${rpc} ${action}`);
    return route.fulfill({ headers, json: answer ? answer() : null });
  });
  return unexpected;
}
