/**
 * The upload form, the "Certificates you sent" list and HR's review screen,
 * rendered for real in jsdom over the demo API. All names are made up.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { addDaysToDay, type CertificateTypeOption, type DecideCertificateInput, type SubmitCertificateInput } from "../../data/certificateSubmissions";
import type { ComplyraApi } from "../../data/localApi";
import { centralTodayIso } from "../../data/menuRecords";
import type { ReadinessApi, ReadinessItem, ReadinessStore, StaffReadiness } from "../../data/staffReadiness";
import type { SessionUser, StaffCertificate } from "../../data/types";
import type { CertificateSubmission } from "../../data/certificateSubmissions";
import { linesPdf } from "../../testSupport/pdfFixtures";

const TODAY = centralTodayIso();
const DONE = addDaysToDay(TODAY, -3);
const usDate = (day: string) => { const [y, m, d] = day.split("-"); return `${m}/${d}/${y}`; };
const COURSE = "State Abuse and Neglect Prevention";
const certificatePdf = (name: string) => linesPdf([
  "Certificate of Completion", "This is to certify that", name, "has successfully completed the course", COURSE,
  `on ${usDate(DONE)}`, "for a total of 1.00 training hours",
]);

const ABUSE = {
  id: "req-abuse", agencyId: "agency-1", key: "abuse", label: "Abuse and neglect training", kind: "training" as const,
  dueEveryDays: 365, requiredRoleKeys: [], active: true,
};
const OPTIONS: CertificateTypeOption[] = [
  { id: "requirement:req-abuse", label: ABUSE.label, requirementId: ABUSE.id, matchKeys: ["abuse"], dueEveryDays: 365 },
  { id: "requirement:req-cpr", label: "CPR", requirementId: "req-cpr", matchKeys: ["cpr"], dueEveryDays: null },
];
const session = (userId: string, fullName: string, roleKey: string) =>
  ({ userId, fullName, role: roleKey, roleKey, agencyId: "agency-1", permissions: {} }) as unknown as SessionUser;
const HR = session("hr-1", "Avery Example", "hr");
const STAFF = session("staff-1", "Morgan Sample", "dsp");

function submission(over: Partial<CertificateSubmission> = {}): CertificateSubmission {
  return {
    id: "sub-1", agencyId: "agency-1", userId: STAFF.userId, staffName: STAFF.fullName, status: "pending", certName: COURSE,
    requirementId: ABUSE.id, typeLabel: ABUSE.label, issuedOn: DONE, expiresOn: null, issuer: null, filePath: "p", fileName: "c.pdf",
    fileSha256: "a".repeat(64), sameFileAsOther: false, submittedAt: `${DONE}T15:00:00.000Z`, decidedBy: null, decidedAt: null,
    decisionReason: null, certificateId: null, ...over,
  };
}

const store = {
  listReadinessRequirements: async () => [ABUSE],
  getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
  listBinderDocuments: async () => [], getEmergencyContact: async () => null, listDocuments: async () => [], listDocumentAcks: async () => [],
  peekBinder: async (staffId: string) => ({ id: "", agencyId: "agency-1", staffId, sections: [], createdAt: "", updatedAt: "" }),
} as unknown as ReadinessStore;

describe("staff certificate uploads", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Upload: typeof import("./CertificateUploadDialog").default;
  let Queue: typeof import("./CertificateReviewQueue").default;
  let Mine: typeof import("./MyCertificateUploads");
  let DataContext: typeof import("../../data/DataProvider").DataContext;
  let Hooks: typeof import("../readiness/useStaffReadiness");

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of ["HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment", "HTMLInputElement",
      "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement",
      "HTMLLabelElement", "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event", "MouseEvent",
      "KeyboardEvent", "FocusEvent", "NodeFilter"]) setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    // jsdom lays nothing out; the drawn pages are tested in tests/document-preview-close.spec.ts.
    setGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    dom.window.Element.prototype.getAnimations = () => [];
    URL.createObjectURL = () => "blob:test";
    URL.revokeObjectURL = () => {};
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ({ default: Upload } = await import("./CertificateUploadDialog"));
    ({ default: Queue } = await import("./CertificateReviewQueue"));
    Mine = await import("./MyCertificateUploads");
    ({ DataContext } = await import("../../data/DataProvider"));
    Hooks = await import("../readiness/useStaffReadiness");
  });
  after(() => dom.window.close());

  const body = () => dom.window.document.body;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string) => {
    const found = body().querySelector<T>(`[name="${name}"]`);
    assert.ok(found, `field ${name}`);
    return found;
  };
  const button = (text: RegExp) => {
    const found = [...body().querySelectorAll("button")].find((b) => text.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
    assert.ok(found, `button ${text}`);
    return found;
  };
  async function settle(until: () => boolean) {
    for (let i = 0; i < 200 && !until(); i += 1) {
      await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    }
    assert.ok(until(), `did not settle: ${body().textContent?.slice(0, 600)}`);
  }
  const press = (target: HTMLElement) => React.act(async () => { target.click(); });
  async function type(name: string, value: string) {
    const target = field(name);
    const proto = Object.getPrototypeOf(target) as object;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(target, value);
      target.dispatchEvent(new dom.window.Event(target.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    });
  }
  async function pick(file: File) {
    const input = field("file");
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await React.act(async () => { input.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
  }
  async function mount(node: React.ReactNode) {
    Hooks.resetReadinessCache();
    const host = dom.window.document.createElement("div");
    body().appendChild(host);
    const root = createRoot(host);
    await React.act(async () => root.render(node));
    return async () => { await React.act(async () => root.unmount()); host.remove(); };
  }
  const pdf = (name: string) => new File([certificatePdf(name) as BlobPart], "course.pdf", { type: "application/pdf" });

  async function openUpload(startWith: CertificateTypeOption | null = null) {
    const sent: SubmitCertificateInput[] = [];
    let done = 0;
    const close = await mount(React.createElement(Upload, {
      api: { submitCertificate: async (input: SubmitCertificateInput) => { sent.push(input); } },
      staffName: STAFF.fullName, options: OPTIONS, startWith, onClose: () => {}, onSent: () => { done += 1; },
    }));
    return { sent, close, done: () => done };
  }

  it("fills the form from the PDF, sends nothing by itself, and keeps what the person typed", async () => {
    const form = await openUpload();
    await type("certName", "My own title");
    await pick(pdf("Morgan Sample"));
    await settle(() => field("issuedOn").value !== "");
    assert.equal(field("certName").value, "My own title", "typed text wins over the file");
    assert.equal(field("issuedOn").value, DONE);
    assert.equal(field("type").value, "requirement:req-abuse", "the type is suggested from the course title");
    assert.equal(field("expiresOn").value, addDaysToDay(DONE, 365), "the agency's rule sets the expiry");
    assert.match(body().textContent ?? "", /Check every box before you send/);
    assert.doesNotMatch(body().textContent ?? "", /hour/i);
    assert.equal(form.sent.length, 0);
    await type("issuedOn", TODAY);
    assert.equal(field("expiresOn").value, addDaysToDay(TODAY, 365), "the expiry follows the date");
    await press(button(/Send to HR/));
    await settle(() => form.done() === 1);
    const { file, ...values } = form.sent[0];
    assert.equal(file.name, "course.pdf");
    assert.deepEqual(values, {
      certName: "My own title", issuedOn: TODAY, expiresOn: addDaysToDay(TODAY, 365), issuer: null, requirementId: ABUSE.id, typeLabel: ABUSE.label,
    });
    await form.close();
  });

  it("points at the box that needs fixing, and lets a different name through with a note", async () => {
    const form = await openUpload(OPTIONS[1]);
    await press(button(/Send to HR/));
    await settle(() => field("file").getAttribute("aria-invalid") === "true");
    assert.equal(dom.window.document.activeElement, field("file"));
    await pick(pdf("Riley Other"));
    await settle(() => /does not match your name/.test(body().textContent ?? ""));
    assert.equal(field("type").value, "requirement:req-cpr", "the row it was opened from stays chosen");
    assert.equal(field("expiresOn").value, "", "no rule and nothing printed: left for HR");
    await press(button(/Send to HR/));
    await settle(() => form.done() === 1);
    assert.equal(form.sent[0].expiresOn, null);
    await form.close();
  });

  it("a photo is accepted and typed in by hand", async () => {
    const form = await openUpload();
    await pick(new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" }));
    await settle(() => /could not read this file/.test(body().textContent ?? ""));
    assert.equal(button(/Send to HR/).hasAttribute("disabled"), false);
    await form.close();
  });

  it("My Compliance offers an upload on an unmet row, says when HR has it, and shows the reason when not approved", async () => {
    const item = (id: string, status: ReadinessItem["status"]) => ({
      source: "requirement", requirement: { ...ABUSE, id }, status, dueOn: null, evidenceNote: "",
    }) as unknown as ReadinessItem;
    const readiness = { requirements: [item("req-abuse", "missing_or_expired"), item("req-two", "missing_or_expired")], binder: null } as unknown as StaffReadiness;
    const api = {
      listMyCertificateSubmissions: async () => [submission(), submission({ id: "sub-2", certName: "Old card", requirementId: null, typeLabel: null, status: "rejected", decidedAt: `${TODAY}T15:00:00Z`, decisionReason: "The photo is blurry." })],
    } as unknown as ComplyraApi;
    function Probe() {
      const mine = Mine.useMyCertificates(STAFF, readiness);
      return React.createElement("div", null, mine.panel,
        React.createElement("p", { id: "waiting" }, mine.rowAction(item("req-abuse", "missing_or_expired"))),
        React.createElement("p", { id: "unmet" }, mine.rowAction(item("req-two", "missing_or_expired"))),
        React.createElement("p", { id: "met" }, mine.rowAction(item("req-two", "complete"))));
    }
    const close = await mount(React.createElement(DataContext.Provider, { value: { api } as never }, React.createElement(Probe)));
    await settle(() => /The photo is blurry/.test(body().textContent ?? ""));
    const at = (id: string) => dom.window.document.getElementById(id)?.textContent ?? "";
    assert.match(at("waiting"), /waiting for HR/);
    assert.match(at("unmet"), /Upload certificate/);
    assert.equal(at("met"), "");
    assert.match(body().textContent ?? "", /Waiting for HR[\s\S]*Not approved/);
    await close();
  });

  async function openReview(row: CertificateSubmission, records: StaffCertificate[] = [], printed = "Riley Other") {
    const decisions: DecideCertificateInput[] = [];
    const api = {
      listCertificateSubmissions: async () => [row],
      certificateSubmissionFile: async () => ({ bytes: certificatePdf(printed), contentType: "application/pdf", fileName: "c.pdf" }),
      listCertificates: async () => records,
      decideCertificateSubmission: async (input: DecideCertificateInput) => { decisions.push(input); },
    } as unknown as ComplyraApi;
    const close = await mount(React.createElement(Hooks.ReadinessDepsContext.Provider, { value: { store, api: api as unknown as ReadinessApi } },
      React.createElement(Queue, { api, session: HR, roleKeyOf: () => "dsp", onApproved: () => {} })));
    await settle(() => /Morgan Sample|Avery Example/.test(body().textContent ?? ""));
    return { decisions, close };
  }

  it("HR sees entered against read, a different name, a shared file, and approves a renewal", async () => {
    const old = { id: "cert-old", userId: STAFF.userId, certName: "Abuse course", issuedOn: addDaysToDay(DONE, -360), expiresOn: addDaysToDay(TODAY, 5), requirementId: ABUSE.id } as StaffCertificate;
    const longer = { ...old, id: "cert-long", certName: "Abuse course two", expiresOn: addDaysToDay(TODAY, 900) };
    const entered = addDaysToDay(DONE, -1);
    const review = await openReview(submission({ issuedOn: entered, sameFileAsOther: true }), [old, longer]);
    await press(button(/^Review /));
    await settle(() => /Check the name/.test(body().textContent ?? "") && !button(/^\s*Approve/).hasAttribute("disabled"));
    const text = body().textContent ?? "";
    assert.match(text, /certificate says Riley Other, and it was sent by Morgan Sample/);
    assert.match(text, /Another staff member already sent this same file/);
    assert.match(text, /\(different\)/, "the date read from the file differs from the one entered");
    assert.doesNotMatch(text, /hour/i);
    assert.equal(field("counts").value, "requirement:req-abuse");
    assert.equal(field("saveAs").value, "cert-old", "the renewal is suggested, never a longer certificate");
    assert.equal(field("expiresOn").value, addDaysToDay(entered, 365));
    await type("issuedOn", DONE);
    await press(button(/^\s*Approve/));
    await settle(() => review.decisions.length === 1);
    assert.deepEqual(review.decisions[0], {
      submissionId: "sub-1", approve: true, certName: COURSE, issuedOn: DONE, expiresOn: addDaysToDay(DONE, 365), issuer: null,
      requirementId: ABUSE.id, replaceCertificateId: "cert-old",
    });
    await review.close();
  });

  it("HR must give a reason to send it back", async () => {
    const review = await openReview(submission(), [], "Morgan Sample");
    await press(button(/^Review /));
    await press(button(/Do not approve/));
    await press(button(/Send back to staff/));
    await settle(() => field("reason").getAttribute("aria-invalid") === "true");
    assert.equal(review.decisions.length, 0);
    assert.doesNotMatch(body().textContent ?? "", /Check the name/);
    await type("reason", "The date is cut off.");
    await press(button(/Send back to staff/));
    await settle(() => review.decisions.length === 1);
    assert.deepEqual(review.decisions[0], { submissionId: "sub-1", approve: false, reason: "The date is cut off." });
    await review.close();
  });

  it("HR gets no review button on their own certificate", async () => {
    const review = await openReview(submission({ userId: HR.userId, staffName: HR.fullName }));
    assert.match(body().textContent ?? "", /Someone else has to review your own certificate/);
    assert.equal([...body().querySelectorAll("button")].some((b) => /Review/.test(b.textContent ?? "")), false);
    await review.close();
  });

  it("every control is at least 48px tall and the review stacks on a phone", () => {
    const css = readFileSync("src/features/certificates/certificateUploads.css", "utf8");
    assert.match(css, /\.cert-send \.form-label :is\(input, select, textarea\) \{\s*min-height: var\(--tap-min\)/);
    assert.match(css, /\.button\.cert-row-upload \{\s*min-height: var\(--tap-min\)/);
    assert.match(css, /@media \(max-width: 760px\) \{\s*\.cert-check \{\s*grid-template-columns: minmax\(0, 1fr\)/);
  });
});
