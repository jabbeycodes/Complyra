/**
 * Size guard for generated PDFs.
 *
 * jsPDF writes a PNG's raw pixels into the file unless the image is
 * compressed. The ComplyRer lockup (1643x512) once made every branded PDF
 * ~3.4 MB — too big to fax or email. Images are now flate-compressed and
 * embedded once (see PDF_IMAGE_COMPRESSION in brandHeader.ts and
 * drawComplyrerBrand in supabase/functions/_shared/packetLayout.ts). These
 * caps fail CI if an uncompressed image slips back in.
 *
 * Run: node --import tsx --test src/pdf/pdfSize.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCarePlanPdf } from "./carePlanPdf";
import { buildPhysicianOrderPdf } from "./physicianOrderPdf";
import { buildRightsPacketPdf } from "./rightsPacketPdf";
import { buildConsentPacketPdf } from "./consentPacketPdf";
import { evergreenDemoLogoDataUrl } from "../data/branding";
import { defaultLetterText, emptyPhysician } from "../data/physicianOrderLetter";
import { RIGHTS_PACKET_COPY_VERSION, type RightsPacket } from "../data/rightsPackets";
import {
  HEALTH_SCOPE,
  PACKET_COPY_VERSION,
  PACKET_ITEMS,
  type PacketSnapshot,
} from "../../supabase/functions/_shared/consentPacketContent";

/** Generous for a branded document with a logo; ~1/20 of the old size. */
const MAX_BRANDED_BYTES = 200 * 1024;

function bytes(doc: { output(type: "arraybuffer"): ArrayBuffer }): number {
  return doc.output("arraybuffer").byteLength;
}

test("a one-page branded PDF stays small, with or without an agency logo", () => {
  for (const logoDataUrl of [null, evergreenDemoLogoDataUrl()]) {
    const doc = buildCarePlanPdf({
      agencyName: "Evergreen Care",
      individualName: "Ellis Hart",
      title: "Person-Centered Support Plan",
      versionLabel: "v3",
      effectiveOn: "2026-09-01",
      logoDataUrl,
    });
    const size = bytes(doc);
    assert.ok(size < MAX_BRANDED_BYTES, `care plan cover is ${size} bytes (logo: ${!!logoDataUrl})`);
  }
});

test("a multi-page physician order letter embeds the logo once", () => {
  const items = Array.from({ length: 80 }, (_, i) => ({
    category: "supply" as const,
    description: `Supply item ${i + 1}`,
  }));
  const doc = buildPhysicianOrderPdf({
    agencyName: "Evergreen Care",
    individualName: "Ellis Hart",
    letterDate: "2026-12-01",
    physician: emptyPhysician(),
    letter: defaultLetterText({ name: "Sam", title: "PM", agencyName: "Evergreen Care" }),
    items,
  });
  assert.ok(doc.getNumberOfPages() >= 2);
  const size = bytes(doc);
  assert.ok(size < MAX_BRANDED_BYTES, `letter is ${size} bytes`);
});

test("consent and rights packets (shared with the edge functions) stay small", () => {
  const rights: RightsPacket = {
    id: "rp", agencyId: "a", individualId: "i", createdBy: "u", createdAt: "2026-11-01T00:00:00Z",
    signerName: "Jordan Lee", reviewedBy: "", packetOn: null, status: "awaiting_signature",
    signer: null, signedAt: null, filedAt: null, evidenceName: null,
    copyVersion: RIGHTS_PACKET_COPY_VERSION,
  };
  const snapshot: PacketSnapshot = {
    individualName: "Harper Soto", agencyName: "Evergreen Care", signerName: "Jordan Lee",
    effectiveOn: "2026-11-02", reviewOn: "2027-11-02", copyVersion: PACKET_COPY_VERSION,
    items: PACKET_ITEMS, healthScope: HEALTH_SCOPE,
  };
  const rightsSize = bytes(buildRightsPacketPdf(rights, "Harper Soto", "Evergreen Care"));
  const consentSize = bytes(buildConsentPacketPdf(snapshot, null, null));
  assert.ok(rightsSize < MAX_BRANDED_BYTES, `rights packet is ${rightsSize} bytes`);
  assert.ok(consentSize < MAX_BRANDED_BYTES, `consent packet is ${consentSize} bytes`);
});
