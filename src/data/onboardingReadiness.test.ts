import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD } from "./types";

test("onboarding moves as a PCSP draft, ISP goal, and allergy are recorded", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD,
  });
  const site = await api.createSite({ name: "Intake Test Home", address: "1 Test Road", programName: "Residential services" });
  const enrolledOn = "2026-12-04";
  const { id } = await api.createIndividual({
    fullName: "Test Individual", siteId: site.id, dateOfBirth: "1990-01-01", enrolledOn,
  });
  const load = () => api.loadWorkspace(session);
  const score = async () => (await load()).individuals.find((row) => row.id === id)?.onboardingReadiness;
  assert.equal(await score(), 0);
  const stack = (await load()).planStacks.find((row) => row.individualId === id);
  assert.ok(stack?.renewals.length);
  assert.ok(stack.renewals.every((row) => row.nextDueOn >= enrolledOn && row.lastUploadedOn === null));

  await api.uploadDocument({
    individualId: id, title: "PCSP", kind: "pcsp",
    file: new File(["%PDF-1.7"], "plan.pdf", { type: "application/pdf" }),
    pageCount: 1, effectiveOn: enrolledOn,
  });
  assert.equal(await score(), 33);

  const { scoringMethods } = await api.getIspData(id);
  await api.createIspProgram(id, {
    name: "Community participation", goalService: "Participate in a community activity",
    planYear: "2026", effectiveOn: enrolledOn, expiresOn: "2027-12-04",
    schedule: "per_day", maxEntriesPerDay: 1, scoringMethodId: scoringMethods[0].id,
  });
  assert.equal(await score(), 67);

  await api.updateIndividualAllergies(id, [{ allergen: "Pollen", reaction: "Sneezing", status: "active" }]);
  assert.equal(await score(), 100);
});
