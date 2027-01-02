/**
 * Intake Phase 2 — the onboarding PCSP runs the same AI pipeline as
 * Document upload, and the chart's intake line reports where intake stands.
 *
 * Run: node --import tsx --test src/features/documents/intakeOnboarding.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
} from "../../data/seed";
import * as appTypes from "../../data/types";
import { getDocumentsApi } from "./documents";
import { runAiDocumentUpload, type AiUploadPhase } from "./aiUpload";
import { intakeChips, type IntakeFacts } from "./IntakeStatus";
import type { TextExtractLoaders } from "./extractText";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

/** A PDF "parser" that returns fixed text, as the extractText tests do. */
const loaders: TextExtractLoaders = {
  async loadPdfJs() {
    return {
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: () =>
            Promise.resolve({
              getTextContent: () =>
                Promise.resolve({
                  items: [{ str: "PCSP text: outcomes, protocols, diet and staff training for the individual, reviewed annually by the whole planning team, with physician orders on file." }],
                }),
            }),
        }),
        // pdfjs-dist 6: teardown belongs to the loading task, not the document.
        destroy: () => Promise.resolve(),
      }),
      GlobalWorkerOptions: { workerSrc: "" },
    } as never;
  },
  async loadMammoth() {
    throw new Error("not a DOCX");
  },
};

const pdf = () => new File(["%PDF-1.4 fixture"], "pcsp.pdf", { type: "application/pdf" });

test("a new Individual's PCSP goes through AI extraction and waits for review", async () => {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD_VALUE });
  // Demo homes are at capacity; intake goes to a new home.
  const site = await api.createSite({ name: "Birch House", address: "1 Birch Ln", programName: "Residential services" });
  const created = await api.createIndividual({
    fullName: "Riley Intake",
    dateOfBirth: "1990-05-05",
    siteId: site.id,
    file: pdf(),
  });

  const phases: AiUploadPhase[] = [];
  const docs = getDocumentsApi(api);
  const { uploadId, truncatedNote } = await runAiDocumentUpload(
    docs,
    { individualId: created.id, documentType: "pcsp", file: pdf() },
    (phase) => phases.push(phase),
    { intervalMs: 1, loaders },
  );
  assert.deepEqual(phases, ["reading", "uploading", "extracting", "done"]);
  assert.equal(truncatedNote, null);

  const extraction = await docs.getExtraction(uploadId);
  assert.equal(extraction?.individualId, created.id);
  assert.equal(extraction?.status, "ready_for_review");
  assert.ok(extraction!.items.length > 0, "items are proposed");
  assert.ok(extraction!.items.every((item) => item.status === "proposed"), "nothing is tracked before review");
  assert.ok(extraction!.items.some((item) => item.kind === "isp_goal"), "goals are proposed");
  assert.ok(extraction!.items.some((item) => item.kind === "physician_order"), "orders are proposed");

  // The intake line on the chart points at that review.
  const uploads = await docs.listUploads({ individualId: created.id });
  const chips = intakeChips({ uploads, itemsWaiting: 0, activeOrders: 0, physicianName: null });
  assert.equal(chips[0].text, "PCSP ready for review");
  assert.equal(chips[0].uploadId, uploadId);
});

test("an unsupported file is refused before anything is stored", async () => {
  let called = false;
  const docs = { uploadDocument: async () => { called = true; return { uploadId: "x" }; } } as never;
  await assert.rejects(
    runAiDocumentUpload(docs, { individualId: "i", documentType: "pcsp", file: new File(["x"], "notes.txt", { type: "text/plain" }) }),
  );
  assert.equal(called, false);
});

test("a stuck extraction times out with a message that says it is still running", async () => {
  const docs = {
    uploadDocument: async () => ({ uploadId: "u1" }),
    getExtraction: async () => null,
  } as never;
  await assert.rejects(
    runAiDocumentUpload(docs, { individualId: "i", documentType: "pcsp", file: pdf() }, undefined, { intervalMs: 1, timeoutMs: 5, loaders }),
    /still running/,
  );
});

test("intake chips: review first, then approved items not turned on, then physician and orders", () => {
  const base: IntakeFacts = { uploads: [], itemsWaiting: 0, activeOrders: 0, physicianName: null };
  const upload = (id: string, status: IntakeFacts["uploads"][number]["status"], createdAt: string) => ({
    uploadId: id, individualId: "i", individualName: "Riley", documentType: "pcsp" as const,
    fileName: "pcsp.pdf", status, createdAt,
  });

  assert.deepEqual(intakeChips(base).map((c) => [c.text, c.tone]), [
    ["No PCSP reviewed yet", "missing"],
    ["No physician in provider contacts", "missing"],
    ["No physician orders on file", "missing"],
  ]);

  const approved = intakeChips({
    ...base,
    uploads: [upload("old", "approved", "2026-01-01")],
    itemsWaiting: 3,
    activeOrders: 1,
    physicianName: "Dr. Maya Chen",
  });
  assert.deepEqual(approved.map((c) => c.text), [
    "3 approved items not turned on yet",
    "Physician: Dr. Maya Chen",
    "1 physician order on file",
  ]);
  assert.equal(intakeChips({ ...base, uploads: [upload("old", "approved", "2026-01-01")] })[0].text, "PCSP reviewed");

  const newer = intakeChips({
    ...base,
    uploads: [upload("old", "approved", "2026-01-01"), upload("new", "ready_for_review", "2026-12-01")],
  });
  assert.equal(newer[0].uploadId, "new", "a PCSP waiting for review comes first");
});

test("intake chips: an approved PCSP acknowledgment replaces the missing PCSP line", () => {
  const base: IntakeFacts = {
    uploads: [], itemsWaiting: 0, activeOrders: 0, physicianName: null,
    // 11:30 PM on Dec 27 at the agency, already Dec 28 in UTC.
    pcspApproval: { approvedBy: "Test Approver", approvedAt: "2026-12-28T05:30:00Z" },
  };
  const upload = (status: IntakeFacts["uploads"][number]["status"]) => ({
    uploadId: "u", individualId: "i", individualName: "Riley", documentType: "pcsp" as const,
    fileName: "pcsp.pdf", status, createdAt: "2026-12-01",
  });
  const pcspLines = (facts: IntakeFacts) => intakeChips(facts).slice(0, -2).map((c) => c.text);
  const reviewed = "PCSP reviewed · Approved by Test Approver · Dec 27, 2026, 11:30 PM Central";

  assert.deepEqual(pcspLines(base), [reviewed]);
  assert.deepEqual(pcspLines({ ...base, pcspApproval: null }), ["No PCSP reviewed yet"]);
  assert.deepEqual(
    pcspLines({ ...base, pcspApproval: { approvedBy: null, approvedAt: "2026-12-28T05:30:00Z" } }),
    ["PCSP reviewed · Approved by former staff member · Dec 27, 2026, 11:30 PM Central"],
  );
  // AI extraction is its own step and keeps its own line beside the approval.
  assert.deepEqual(pcspLines({ ...base, uploads: [upload("ready_for_review")] }), [reviewed, "PCSP ready for review"]);
  assert.deepEqual(pcspLines({ ...base, uploads: [upload("approved")] }), [reviewed, "PCSP extraction reviewed"]);
});
