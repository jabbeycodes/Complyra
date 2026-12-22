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
import { loadEmergencySheet, orderDirections } from "./loadEmergencySheet";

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
      profile: normalizeProfile({ id: "i", fullName: "Sample Person" } as never, {}), load: async () => ({ name: "", blob: new Blob() }),
    }));
    assert.match(html, /Not recorded yet:.*Allergies; Code status/);
    assert.match(html, /Print emergency sheet/);
    assert.match(html, /Download emergency sheet/);
  });
});
