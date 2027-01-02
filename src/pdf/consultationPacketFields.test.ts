/**
 * The blank consultation packet can be typed into in an ordinary PDF viewer
 * (#110). Read, filled, saved and drawn with the real pdf.js, so these check
 * what a clinic's viewer sees and not which bytes jsPDF wrote.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { emptyProfile } from "../data/planStack";
import { blankConsultationFields } from "../data/consultationForms";
import { buildConsultationPacketPdf, CONSULTATION_PAGE_BOTTOM } from "./consultationPacketPdf";

const require = createRequire(import.meta.url);
type PacketInput = Parameters<typeof buildConsultationPacketPdf>[0];

const packet = (over: Partial<PacketInput> = {}) =>
  new Uint8Array(buildConsultationPacketPdf({
    agencyName: "Test Agency",
    individualName: "Test Individual",
    dateOfBirth: "1984-03-12",
    siteName: "Test House",
    programName: "Residential services",
    profile: emptyProfile({ id: "i1", agencyId: "a1", siteId: "s1", fullName: "Test Individual", dateOfBirth: "1984-03-12" }),
    appointment: {
      id: "appt-1", agencyId: "a1", individualId: "i1", startsOn: "2026-09-22", startTime: "09:30", endTime: "10:15",
      timezone: "America/Chicago", consultant: "The neurologist", specialty: "Neurology", reason: "Follow-up", visitAddress: "",
      createdBy: "u1", createdByName: "The manager", createdAt: "2026-09-10T14:00:00.000Z",
      updatedBy: "", updatedByName: "", updatedAt: "2026-09-10T14:00:00.000Z",
      deletedBy: "", deletedByName: "", deletedAt: null, completedBy: "", completedByName: "", completedAt: null,
      visitComments: "", consultationFileId: null,
    },
    medications: [{ name: "Test medicine", strength: "500 mg" }],
    generatedByName: "The manager",
    generatedAt: "2026-09-12T18:00:00.000Z",
    ...over,
  }).output("arraybuffer"));

interface Field {
  id: string; page: number; name: string; label: string; type: string; rect: number[];
  multiLine?: boolean; radioButton?: boolean; buttonValue?: string; fieldValue?: unknown; fontSize?: number;
}

async function read(data: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
  const task = pdfjs.getDocument({ data: data.slice(), verbosity: 0 });
  const doc = await task.promise;
  const fields: Field[] = [];
  for (let page = 1; page <= doc.numPages; page += 1) {
    for (const a of await (await doc.getPage(page)).getAnnotations()) {
      if (a.subtype !== "Widget") continue;
      fields.push({
        id: a.id, page, name: a.fieldName, label: a.alternativeText, type: a.fieldType, rect: a.rect, multiLine: a.multiLine,
        radioButton: a.radioButton, buttonValue: a.buttonValue, fieldValue: a.fieldValue, fontSize: a.defaultAppearanceData?.fontSize,
      });
    }
  }
  return { doc, fields, close: () => task.destroy() };
}

const TEXT_FIELDS = [
  ["consultation.findings", "Findings / Recommendations", true],
  ["consultation.comments", "Comments / Notes", true],
  ["consultation.follow_up_date", "Follow-Up Date", false],
  ["consultation.follow_up_details", "Appointment Details", true],
  ["consultation.consultant_signature", "Consultant signature", false],
  ["consultation.signature_date", "Signature date", false],
] as const;

test("a blank packet has a named field for every answer", async () => {
  const { fields, close } = await read(packet());
  const text = fields.filter((f) => f.type === "Tx");
  assert.deepEqual(text.map((f) => [f.name, f.label, f.multiLine]), TEXT_FIELDS.map((f) => [...f]));
  // Size 0 asks the viewer to shrink a long answer to its box.
  assert.deepEqual(text.map((f) => f.fontSize), text.map(() => 0));
  await close();
});

test("answers saved in one viewer can be read in another: the form declares the font they are typed in", async () => {
  const bytes = Buffer.from(packet()).toString("latin1");
  const formId = /\/AcroForm (\d+) 0 R/.exec(bytes)?.[1];
  const form = new RegExp(`\\n${formId} 0 obj\\n([\\s\\S]*?)endobj`).exec(bytes)?.[1] ?? "";
  // Without both, viewers save typed words in a font the file does not have, and others show nothing.
  const font = /\/DA \(\/(F\d+) 0 Tf/.exec(form)?.[1];
  const resourcesId = /\/DR (\d+) 0 R/.exec(form)?.[1];
  assert.ok(font && resourcesId, `the form names a font and where it is: ${form}`);
  const resources = new RegExp(`\\n${resourcesId} 0 obj\\n([\\s\\S]*?)endobj`).exec(bytes)?.[1] ?? "";
  const fontId = new RegExp(`/${font} (\\d+) 0 R`).exec(resources)?.[1];
  assert.match(new RegExp(`\\n${fontId} 0 obj\\n([\\s\\S]*?)endobj`).exec(bytes)?.[1] ?? "", /\/BaseFont \/Helvetica\n/);
});

test("Yes and No are one question, and neither is chosen for the consultant", async () => {
  const { fields, close } = await read(packet());
  const choices = fields.filter((f) => f.type === "Btn");
  assert.deepEqual(choices.map((f) => [f.name, f.radioButton, f.buttonValue]), [
    ["consultation.follow_up_required", true, "yes"],
    ["consultation.follow_up_required", true, "no"],
  ]);
  assert.ok(choices.every((f) => !f.fieldValue || f.fieldValue === "Off"), "not answered yet");
  await close();
});

test("typed answers are still there when the saved file is opened again", async () => {
  const first = await read(packet());
  const id = (name: string, value?: string) => first.fields.find((f) => f.name === name && (!value || f.buttonValue === value))!.id;
  for (const [name] of TEXT_FIELDS) first.doc.annotationStorage.setValue(id(name), { value: `Typed in ${name}` });
  first.doc.annotationStorage.setValue(id("consultation.follow_up_required", "yes"), { value: true });
  first.doc.annotationStorage.setValue(id("consultation.follow_up_required", "no"), { value: false });
  const saved = await first.doc.saveDocument();
  await first.close();

  const again = await read(saved);
  for (const [name] of TEXT_FIELDS) assert.equal(again.fields.find((f) => f.name === name)?.fieldValue, `Typed in ${name}`);
  assert.deepEqual(again.fields.filter((f) => f.type === "Btn").map((f) => f.fieldValue), ["yes", "yes"], "the one answer is Yes");
  await again.close();
});

test("fields stay on the page, above the footer and apart, however long the medication list", async () => {
  for (let count = 0; count <= 40; count += 4) {
    const { fields, close } = await read(packet({
      medications: Array.from({ length: count }, (_, i) => ({ name: `Medicine ${i + 1}`, strength: "5 mg" })),
    }));
    assert.equal(fields.length, 8, `${count} medicines: every field is there`);
    for (const f of fields) {
      const [left, bottom, right, top] = f.rect;
      assert.ok(left >= 54 && right <= 558.5, `${count} medicines: ${f.name} is inside the margins`);
      assert.ok(bottom >= 792 - CONSULTATION_PAGE_BOTTOM && top <= 792, `${count} medicines: ${f.name} clears the footer`);
      for (const other of fields) {
        if (other === f || other.page !== f.page) continue;
        const apart = other.rect[0] >= right || other.rect[2] <= left || other.rect[1] >= top || other.rect[3] <= bottom;
        assert.ok(apart, `${count} medicines: ${f.name} does not cover ${other.name}`);
      }
    }
    await close();
  }
});

test("a packet printed blank still has Yes and No boxes to tick by hand", async () => {
  const { doc, fields, close } = await read(packet());
  const { createCanvas } = require("@napi-rs/canvas");
  const scale = 2;
  const choices = fields.filter((f) => f.type === "Btn");
  assert.equal(choices.length, 2);
  for (const f of choices) {
    const page = await doc.getPage(f.page);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(viewport.width, viewport.height);
    const canvasContext = canvas.getContext("2d");
    await page.render({ canvas, canvasContext, viewport, intent: "print" } as never).promise;
    const [left, bottom, right, top] = f.rect;
    const middle = (viewport.height - ((bottom + top) / 2) * scale) | 0;
    /** The darkest pixel within two points of an edge, halfway up the box. */
    const ink = (x: number) => {
      const { data } = canvasContext.getImageData((x - 2) * scale, middle, 4 * scale, 1);
      let darkest = 255;
      for (let i = 0; i < data.length; i += 4) darkest = Math.min(darkest, data[i]);
      return darkest;
    };
    assert.ok(ink(left) < 160 && ink(right) < 160, `${f.buttonValue} has a printed box`);
  }
  await close();
});

test("a packet already filled in the app has nothing left to type over", async () => {
  for (const status of ["draft", "signed"] as const) {
    const visit = { ...blankConsultationFields("Follow-up"), findings: "Stable.", followUpRequired: false, providerName: "The neurologist", signedOn: "2026-09-22", status };
    const { fields, close } = await read(packet({ visit }));
    assert.deepEqual(fields, [], status);
    await close();
  }
});
