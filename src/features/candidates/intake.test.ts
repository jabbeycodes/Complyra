import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  collectUploads,
  detectUploadType,
  intakeFields,
  MAX_FILE_BYTES,
  uploadMessages,
  type UploadFile,
} from "./intake";

const MB = 1024 * 1024;
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A File-like upload of `size` bytes starting with `header`, without allocating it until read. */
function upload(name: string, size: number, header = PDF): UploadFile {
  return {
    name,
    size,
    async arrayBuffer() {
      const bytes = new Uint8Array(size);
      bytes.set(header);
      return bytes.buffer;
    },
  };
}

describe("candidate upload validation", () => {
  it("accepts a 3 MB PDF that the old 2 MB cap rejected", async () => {
    const answers = await collectUploads([["name", "Applicant"], ["resume", upload("cv.pdf", 3 * MB)]]);
    assert.equal(answers.name, "Applicant");
    assert.ok(answers.resume?.startsWith("JVBERi0"));
    assert.equal(answers.resume__name, "cv.pdf");
  });

  it("rejects an 11 MB single file with the plain message", async () => {
    await assert.rejects(collectUploads([["resume", upload("cv.pdf", 11 * MB)]]), { message: uploadMessages.fileSize });
    assert.equal(uploadMessages.fileSize, "Keep each file at 10 MB or less.");
  });

  it("accepts a file of exactly 10 MB", async () => {
    const answers = await collectUploads([["resume", upload("cv.pdf", MAX_FILE_BYTES)]]);
    assert.ok(answers.resume);
  });

  it("rejects more than 30 MB across a submission", async () => {
    await assert.rejects(collectUploads([
      ["resume", upload("a.pdf", 8 * MB)],
      ["education_certificate", upload("b.pdf", 8 * MB)],
      ["cpr_certificate", upload("c.pdf", 8 * MB)],
      ["l1ma_certificate", upload("d.pdf", 8 * MB)],
    ]), { message: "Uploads total 30 MB or less." });
  });

  it("accepts JPG and PNG by their bytes", async () => {
    assert.equal(detectUploadType(new Uint8Array(JPEG)), "image/jpeg");
    assert.equal(detectUploadType(new Uint8Array(PNG)), "image/png");
    assert.equal(detectUploadType(new Uint8Array(PDF)), "application/pdf");
    const answers = await collectUploads([
      ["resume", upload("photo.jpg", 1000, JPEG)],
      ["cpr_certificate", upload("card.png", 1000, PNG)],
    ]);
    assert.ok(answers.resume?.startsWith("/9j/"));
    assert.ok(answers.cpr_certificate?.startsWith("iVBORw0KGgo"));
  });

  it("rejects a file that is not a document, whatever its name says", async () => {
    const gif = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
    assert.equal(detectUploadType(new Uint8Array(gif)), null);
    await assert.rejects(collectUploads([["resume", upload("cv.pdf", 100, gif)]]),
      { message: "Upload documents as PDF, JPG, or PNG files." });
  });

  it("skips empty file inputs", async () => {
    const answers = await collectUploads([["resume", upload("", 0)]]);
    assert.equal(answers.resume, undefined);
  });

  it("sends additional documents as one manifest counted toward the total", async () => {
    const answers = await collectUploads([
      ["additional_documents", upload("letter.pdf", 100)],
      ["additional_documents", upload("badge.png", 100, PNG)],
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(answers.additional_documents!), (c) => c.charCodeAt(0))));
    assert.deepEqual(manifest.map((entry: { name: string; type: string }) => [entry.name, entry.type]),
      [["letter.pdf", "application/pdf"], ["badge.png", "image/png"]]);
    await assert.rejects(collectUploads([
      ["resume", upload("cv.pdf", 9 * MB)],
      ["additional_documents", upload("a.pdf", 9 * MB)],
      ["additional_documents", upload("b.pdf", 9 * MB)],
      ["additional_documents", upload("c.pdf", 9 * MB)],
    ]), { message: uploadMessages.totalSize });
    await assert.rejects(collectUploads(Array.from({ length: 11 }, (_, index) =>
      ["additional_documents", upload(`${index}.pdf`, 10)] as [string, UploadFile])), { message: uploadMessages.fileCount });
  });

  it("orders the new certificate and identity fields as specified", () => {
    const keys = intakeFields.map((field) => field.key);
    const at = (key: string) => keys.indexOf(key as never);
    assert.deepEqual(keys.slice(at("cpr_certificate"), at("additional_documents") + 1),
      ["cpr_certificate", "l1ma_certificate", "cpi_certificate", "pbs_certificate", "additional_documents"]);
    assert.ok(at("drivers_license") < at("i9_list_a") && at("i9_list_a") < at("other_document"));
  });
});
