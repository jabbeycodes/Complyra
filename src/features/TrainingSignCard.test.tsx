import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { DataContext } from "../data/DataProvider";
import { edgeErrorFromBody } from "../data/hostedApi";
import type { TrainingRowView } from "../data/chart";
import TrainingSignCard from "./TrainingSignCard";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
const signedAt = "2026-12-05T12:00:00Z";
const checklist: TrainingRowView["checklist"] = {
  id: "checklist",
  agencyId: "agency",
  individualId: "individual",
  staffUserId: "holder",
  staffName: "Staff member",
  documentVersionId: null,
  items: [{ id: "line", title: "Training item", initialedAt: signedAt }],
  staffSignedAt: null,
  staffSignatureName: null,
  hmSignedAt: null,
  hmSignatureName: null,
};

before(() => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
});
after(() => dom.window.close());

async function withCard(
  options: { own?: boolean; manager?: boolean; staffSigned?: boolean; incomplete?: boolean; failure?: Error },
  check: (container: HTMLElement) => void | Promise<void>,
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const api = {
    getMySignature: async () => ({}),
    getSignatureEvents: async () => [],
    applySignature: async () => { throw options.failure; },
  };
  try {
    await act(async () => root.render(
      <DataContext.Provider value={{
        api,
        session: { userId: options.own ? "holder" : "manager", fullName: "Test user" },
      } as never}>
        <TrainingSignCard
          row={{
            status: options.staffSigned ? "staff_signed" : "unsigned",
            checklist: {
              ...checklist,
              staffSignedAt: options.staffSigned ? signedAt : null,
              items: options.incomplete ? [{ ...checklist.items[0], initialedAt: null }] : checklist.items,
            },
          }}
          canCheck={false}
          canSignStaff={Boolean(options.own)}
          canSignHm={Boolean(options.manager)}
          onInitial={() => {}}
          onDownload={() => {}}
          onPrint={() => {}}
        />
      </DataContext.Provider>,
    ));
    await check(container);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

test("training checklist renders each signing guard's reason", async () => {
  await withCard({ manager: true }, (container) => {
    assert.match(container.textContent!, /The staff member must sign before the house manager can countersign/);
    assert.doesNotMatch(container.textContent!, /Countersign as/);
  });
  await withCard({ own: true, manager: true, staffSigned: true }, (container) => {
    assert.match(container.textContent!, /You can't countersign your own checklist/);
    assert.doesNotMatch(container.textContent!, /Countersign as/);
  });
  await withCard({ own: true, incomplete: true }, (container) => {
    assert.match(container.textContent!, /Check off every training item before you sign/);
    assert.doesNotMatch(container.textContent!, /Sign as/);
  });
});

test("training checklist renders server refusal and known failure causes, with recovery for unknown failures", async () => {
  const cases = [
    { code: "staff_first", error: "Staff must sign this sheet before the house manager.", expected: /Staff must sign this sheet/ },
    { code: "self_countersign", error: "You can't countersign your own checklist.", expected: /You can't countersign your own checklist/ },
    { code: "signature_image_missing", error: "The adopted signature image was not found.", expected: /adopted signature image was not found/ },
    { error: "Unknown document.", expected: /signing service did not recognize this training checklist/ },
    { expected: /If the problem continues, contact your agency administrator/ },
  ];
  for (const { code, error, expected } of cases) {
    await withCard({ manager: true, staffSigned: true, failure: edgeErrorFromBody({ code, error }, undefined) }, async (container) => {
      const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.includes("Countersign as"));
      assert.ok(button);
      await act(async () => button.click());
      assert.match(container.querySelector(".form-error")?.textContent ?? "", expected);
    });
  }
});
