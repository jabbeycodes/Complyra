import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocalApi, MemoryStore } from "../../data/localApi";
import { createEvergreenSeed } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";
import { normalizeProfile } from "../../data/planStack";
import { REPORT_RUNNERS } from "../reports/reportRunners";
import EmergencySheetCard from "./EmergencySheetCard";
import { EmergencySheetGapsFor } from "./EmergencySheetGaps";
import { emergencySheetGaps } from "../../data/emergencySheet";
import { emergencySheetFacts, loadEmergencySheet, orderDirections } from "./loadEmergencySheet";

async function signedIn(username: string) {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const session = await api.signIn({ agencyCode: "EVERGREEN-MO", username, password: DEMO_PASSWORD });
  return { api, session, workspace: await api.loadWorkspace(session) };
}
const pdfText = async (file: { blob: Blob }) => Buffer.from(await file.blob.arrayBuffer()).toString("latin1");

describe("T689 emergency sheet from the chart", () => {
  it("prints the same sheet from the chart and the Report Library", async () => {
    const ctx = await signedIn("sarah.mitchell");
    const person = ctx.workspace.individuals.find((row) => row.name === "Ellis Hart")!;
    const chart = await loadEmergencySheet({ ...ctx, individualId: person.id });
    const library = await REPORT_RUNNERS["emergency-sheet"](ctx, { siteId: person.siteId, individualId: person.id });
    assert.equal(chart.name, library.name);
    for (const file of [chart, library]) {
      const text = await pdfText(file);
      for (const expected of ["Tree nuts", "Seizure protocol", person.site, `Prepared by ${ctx.session.fullName}`]) {
        assert.ok(text.includes(expected), `prints ${expected}`);
      }
      assert.ok(!text.includes("110245"), "no DMH ID");
    }
  });

  it("T706: warns about the same gaps on screen as the sheet prints", async () => {
    const ctx = await signedIn("sarah.mitchell");
    const person = ctx.workspace.individuals.find((row) => row.name === "Ellis Hart")!;
    const stack = ctx.workspace.planStacks.find((row) => row.individualId === person.id)!;
    const gaps = emergencySheetGaps(stack.profile!, emergencySheetFacts(person, stack));
    assert.ok(gaps.includes("Hospital"));
    const text = (await pdfText(await loadEmergencySheet({ ...ctx, individualId: person.id }))).replace(/\) Tj\s+T\*\s+\(/g, " ");
    for (const gap of gaps) assert.ok(text.includes(gap), gap);
  });

  it("T725: the Report Library shows the chart card's warning, word for word", async () => {
    const { workspace } = await signedIn("sarah.mitchell");
    const warning = (html: string) => html.match(/<p class="emergency-sheet-state">.*?<\/p>/s)?.[0];
    for (const person of workspace.individuals) {
      const stack = workspace.planStacks.find((row) => row.individualId === person.id)!;
      const chart = renderToStaticMarkup(React.createElement(EmergencySheetCard, {
        profile: stack.profile!, facts: emergencySheetFacts(person, stack), load: async () => ({ name: "", blob: new Blob() }),
      }));
      const library = renderToStaticMarkup(React.createElement(EmergencySheetGapsFor, { workspace, individualId: person.id }));
      assert.match(library, /Not recorded yet:/);
      assert.equal(library, warning(chart), person.name);
    }
    assert.equal(renderToStaticMarkup(React.createElement(EmergencySheetGapsFor, { workspace, individualId: "" })), "", "nothing before someone is picked");
  });

  it("T706: a home whose name is its own address is written once", async () => {
    const ctx = await signedIn("sarah.mitchell");
    const person = ctx.workspace.individuals.find((row) => row.name === "Ellis Hart")!;
    const site = ctx.workspace.sites.find((row) => row.id === person.siteId)!;
    Object.assign(site, { name: "1200 Example Dr, Columbia, MO 65202", address: "1200 Example Dr, Columbia, MO 65202", city: "Columbia", zip: "65202" });
    const text = await pdfText(await loadEmergencySheet({ ...ctx, individualId: person.id }));
    assert.equal(text.split("1200 Example Dr").length, 2);
    assert.equal(text.split("65202").length, 2);
  });

  it("prints a behavior plan that failed to load as a failed load", async () => {
    const ctx = await signedIn("sarah.mitchell");
    ctx.api.getBehaviorPlan = async () => { throw new Error("offline"); };
    const text = await pdfText(await loadEmergencySheet({ ...ctx, individualId: ctx.workspace.individuals[0].id }));
    assert.match(text, /could not be read when this sheet was made/);
  });

  it("refuses a person outside the viewer's scope", async () => {
    const ctx = await signedIn("sarah.mitchell");
    await assert.rejects(loadEmergencySheet({ ...ctx, individualId: "someone-else" }), /not loaded/);
  });

  it("writes order directions once", () => {
    assert.equal(orderDirections({ dose: "1 tablet", route: "PO", schedule: "BID", scheduleTimes: ["08:00", "20:00"] }), "1 tablet, PO, BID, at 08:00, 20:00");
    assert.equal(orderDirections(undefined), "");
  });

  it("says what is missing before printing, in words", () => {
    const html = renderToStaticMarkup(React.createElement(EmergencySheetCard, {
      profile: normalizeProfile({ id: "i", fullName: "Sample Person" } as never, {}), facts: { dateOfBirth: "", photo: "missing", protocols: [], medicineCount: 0 }, load: async () => ({ name: "", blob: new Blob() }),
    }));
    assert.match(html, /Not recorded yet:.*Photo; Date of birth; Allergies; Code status/);
    assert.match(html, /Print emergency sheet/);
    assert.match(html, /Download emergency sheet/);
  });
});
