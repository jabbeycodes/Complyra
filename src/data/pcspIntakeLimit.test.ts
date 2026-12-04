import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { CHART_DOCUMENT_MAX_BYTES } from "./documentLimits";
import { MAX_UPLOAD_BYTES } from "../features/documents/extractText";

const pdf = (size: number) => new File([new Uint8Array(size)], "plan.pdf", { type: "application/pdf" });

async function admin() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD });
  // A new, empty home: the demo caps each home at two Individuals.
  const site = await api.createSite({ name: "Juniper House", address: "8 Juniper Court", programName: "Residential services" });
  return { api, siteId: site.id };
}

test("a PCSP filed on the chart may be as large as one sent for AI extraction", () => {
  assert.equal(CHART_DOCUMENT_MAX_BYTES, 15 * 1024 * 1024);
  assert.equal(CHART_DOCUMENT_MAX_BYTES, MAX_UPLOAD_BYTES);
});

test("adding an Individual with a 12 MB PCSP files it; over 15 MB is refused", async () => {
  const { api, siteId } = await admin();
  const created = await api.createIndividual({
    fullName: "Rowan Price", dateOfBirth: "1990-02-14", siteId, file: pdf(12 * 1024 * 1024),
  });
  assert.ok(created.id);
  await assert.rejects(
    api.createIndividual({ fullName: "Avery Stone", dateOfBirth: "1991-03-03", siteId, file: pdf(CHART_DOCUMENT_MAX_BYTES + 1) }),
    /15 MB/,
  );
});
