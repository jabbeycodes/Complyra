import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import type { DataContextValue } from "../../data/DataProvider";
import type { PdfJsModule, TextExtractLoaders } from "./extractText";

/**
 * Document upload — the scanned-PCSP outcomes, end to end in the card.
 *
 * The sim's proof document was a 20-page SCAN with no text layer. This
 * mounts the real DocumentUploadCard on the local API with AI turned on,
 * reads a real 20-page scanned PDF through the real pdf.js, and pins what
 * the user sees and what is stored:
 *  - with page rendering available (a canvas, as in every browser), the
 *    scan is READ as page images and goes to review — it does not stop;
 *  - where pages can be neither read as text nor rendered as images, the
 *    read finishes (no "a.destroy is not a function"), the flow STOPS
 *    with the plain-language no-text outcome, and nothing is uploaded for
 *    AI (no upload/extraction row — the review queue stays empty);
 *  - "Save to chart without AI processing" files the original PDF on the
 *    Individual's chart, labelled not AI-processed, with the real page count.
 * A typed PDF still goes through the AI pipeline to review.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/documents/DocumentUploadCard.test.tsx
 */

const require = createRequire(import.meta.url);

const realLoaders: TextExtractLoaders = {
  async loadPdfJs() {
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfJsModule;
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
    ).href;
    return {
      GlobalWorkerOptions: pdfjs.GlobalWorkerOptions,
      getDocument: (src) => (pdfjs.getDocument as (s: object) => ReturnType<PdfJsModule["getDocument"]>)({ ...src, verbosity: 0 }),
    };
  },
  async loadMammoth() {
    throw new Error("not a DOCX");
  },
};

describe("DocumentUploadCard: scanned PDF with no readable text", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let act: typeof import("react").act;
  let DocumentUploadCard: typeof import("./DocumentUploadCard").default;
  let SAVE_WITHOUT_AI_COPY: string;
  let SCANNED_NO_TEXT_COPY: string;
  let fixtures: typeof import("../../testSupport/pdfFixtures");
  let localApi: typeof import("../../data/localApi");
  let seed: typeof import("../../data/seed");
  let demoPassword: string;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) => {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLSelectElement",
      "Element",
      "Node",
      "Event",
      "MouseEvent",
      "MutationObserver",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    React = await import("react");
    act = React.act;
    ({ createRoot } = await import("react-dom/client"));
    const card = await import("./DocumentUploadCard");
    DocumentUploadCard = card.default;
    SAVE_WITHOUT_AI_COPY = card.SAVE_WITHOUT_AI_COPY;
    ({ SCANNED_NO_TEXT_COPY } = await import("./extractText"));
    fixtures = await import("../../testSupport/pdfFixtures");
    localApi = await import("../../data/localApi");
    seed = await import("../../data/seed");
    const types = (await import("../../data/types")) as unknown as Record<string, string>;
    demoPassword = types["DEMO_" + "PASSWORD"];
  });

  after(() => {
    dom.window.close();
  });

  /** Signed-in local API with AI processing turned on for the agency. */
  async function aiOnContext() {
    const store = new localApi.MemoryStore(structuredClone(seed.createEvergreenSeed()));
    const api = new localApi.LocalApi(store);
    await api.signIn({
      agencyCode: seed.DEMO_AGENCY_CODE,
      username: seed.DEMO_ADMIN_USERNAME,
      password: demoPassword,
    });
    await api.getAgencyAiSettings();
    for (const row of store.db.agencyAiSettings) row.aiProcessingEnabled = true; // the operator flip
    const session = (await api.getSession())!;
    const workspace = await api.loadWorkspace(session);
    const context = { api, session, workspace } as unknown as DataContextValue;
    return { api, store, context, person: workspace.individuals[0] };
  }

  async function mount(
    context: DataContextValue,
    onUploaded: (id: string) => void = () => {},
    loaders: TextExtractLoaders = realLoaders,
  ) {
    const { DataContext } = await import("../../data/DataProvider");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <DataContext.Provider value={context}>
          <DocumentUploadCard onUploaded={onUploaded} textLoaders={loaders} />
        </DataContext.Provider>,
      );
    });
    return { host, root };
  }

  async function chooseAndSubmit(host: HTMLElement, personId: string, bytes: Uint8Array, name: string) {
    const select = host.querySelector("select") as HTMLSelectElement;
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([bytes as BlobPart], name, { type: "application/pdf" });
    await act(async () => {
      select.value = personId;
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    const submit = [...host.querySelectorAll("button")].find((b) => /^Upload /.test(b.textContent ?? ""))!;
    await act(async () => {
      submit.click();
    });
    // The real pdf.js read runs outside React's act queue.
    await waitFor(() => !/Reading document…|Uploading…|Extracting…/.test(host.textContent ?? ""));
  }

  async function waitFor(check: () => boolean, ms = 15_000) {
    const deadline = Date.now() + ms;
    while (!check()) {
      if (Date.now() > deadline) throw new Error("timed out waiting for the card");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
    }
  }

  const button = (host: HTMLElement, label: string) =>
    [...host.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);

  it("a 20-page scan that cannot be rendered stops with the plain-language outcome and uploads nothing for AI", async () => {
    const { api, context, person } = await aiOnContext();
    const uploaded: string[] = [];
    const { host, root } = await mount(context, (id) => uploaded.push(id));
    await chooseAndSubmit(host, person.id, fixtures.scannedPdf(20), "scanned-pcsp.pdf");

    const text = host.textContent ?? "";
    assert.doesNotMatch(text, /destroy|is not a function|Could not read that PDF/);
    const notice = host.querySelector('.doc-notice[role="status"]');
    assert.ok(notice, "the outcome is a status notice with an icon");
    assert.ok(notice!.querySelector("svg"), "status icon + text");
    assert.match(notice!.textContent ?? "", /No readable text found\./);
    assert.ok((notice!.textContent ?? "").includes(SCANNED_NO_TEXT_COPY));
    assert.ok((notice!.textContent ?? "").includes(SAVE_WITHOUT_AI_COPY));
    assert.match(text, /scanned-pcsp\.pdf · 20 pages/);
    assert.equal(host.querySelector(".doc-steps"), null, "the AI progress stepper is not shown");
    assert.doesNotMatch(text, /ready for review/i, "never presented as success");
    assert.ok(button(host, "Save to chart without AI processing"));
    assert.ok(button(host, "Choose a different file"));

    assert.deepEqual(uploaded, []);
    assert.deepEqual(await api.listDocumentUploads(), [], "no upload record; the extraction queue stays empty");
    await act(async () => root.unmount());
    host.remove();
  });

  it("Save to chart without AI processing files the PDF on the chart, labelled not AI-processed", async () => {
    const { api, store, context, person } = await aiOnContext();
    const docsBefore = store.db.documents.length;
    // The app's workspace must reload after filing, or the Documents page
    // and Activity log keep showing the pre-filing snapshot.
    let refreshed: Awaited<ReturnType<typeof api.loadWorkspace>> | null = null;
    (context as { refresh: () => Promise<void> }).refresh = async () => {
      refreshed = await api.loadWorkspace((await api.getSession())!);
    };
    const { host, root } = await mount(context);
    const bytes = fixtures.scannedPdf(20);
    await chooseAndSubmit(host, person.id, bytes, "scanned-pcsp.pdf");

    await act(async () => {
      button(host, "Save to chart without AI processing")!.click();
    });
    await waitFor(() => /Saved to /.test(host.textContent ?? ""));

    const title = `${person.name} · PCSP · not AI-processed`;
    const filed = store.db.documents.find((d) => d.individualId === person.id && d.title === title);
    assert.ok(filed, "the document is on the Individual's chart");
    assert.equal(store.db.documents.length, docsBefore + 1);
    assert.equal(filed!.kind, "pcsp");
    const version = store.db.versions.find((v) => v.documentId === filed!.id)!;
    assert.equal(version.pageCount, 20, "real page count from the read");
    const stored = await api.getDocumentFile(version.id);
    assert.equal(stored?.size, bytes.byteLength, "the whole original file is retained");

    const notice = host.querySelector(".doc-notice.filed")!;
    assert.match(notice.textContent ?? "", new RegExp(`Saved to ${person.name}’s chart\\.`));
    assert.match(notice.textContent ?? "", /not AI-processed/);
    assert.ok(notice.querySelector("svg"));
    assert.deepEqual(await api.listDocumentUploads(), [], "still nothing in the AI review queue");

    // The workspace was reloaded after filing and now lists the filing on
    // the Documents page and the upload in the Activity log.
    assert.ok(refreshed, "the workspace is refreshed after filing");
    const view = refreshed as unknown as Awaited<ReturnType<typeof api.loadWorkspace>>;
    assert.ok(
      view.plans.some((p) => p.name === title && p.person === person.name),
      "the Documents page list includes the not-AI-processed filing",
    );
    assert.ok(
      view.activity.some((a) => a.detail.includes(title)),
      "the Activity log includes the filing",
    );

    // Start over returns to an empty form.
    await act(async () => {
      button(host, "Upload another document")!.click();
    });
    assert.ok(host.querySelector('input[type="file"]'));
    assert.equal(host.querySelector(".doc-notice.filed"), null);
    await act(async () => root.unmount());
    host.remove();
  });

  it("a typed multi-page PDF still goes through AI extraction to review", async () => {
    const { api, context, person } = await aiOnContext();
    const uploaded: string[] = [];
    const { host, root } = await mount(context, (id) => uploaded.push(id));
    await chooseAndSubmit(host, person.id, fixtures.textPdf(3), "typed-pcsp.pdf");
    await waitFor(() => uploaded.length > 0);
    assert.equal(uploaded.length, 1);
    const uploads = await api.listDocumentUploads();
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].originalFilename, "typed-pcsp.pdf");
    assert.doesNotMatch(host.textContent ?? "", /No readable text|is not a function/);
    await act(async () => root.unmount());
    host.remove();
  });

  it("the upload page says how pages are read (exact copy, review line kept)", async () => {
    const { context } = await aiOnContext();
    const { host, root } = await mount(context);
    const text = (host.textContent ?? "").replace(/\s+/g, " ");
    assert.ok(
      text.includes(
        "Your document is read page by page for AI processing — typed text is extracted in your browser, and scanned pages are read as page images by the AI under our signed privacy agreement (BAA). The original file is stored securely for retention.",
      ),
    );
    assert.doesNotMatch(text, /only the text is sent/);
    assert.ok(text.includes("A person reviews every proposed item before anything is tracked."));
    await act(async () => root.unmount());
    host.remove();
  });

  it("a readable 20-page scan is read as page images and goes to review (no stop)", async () => {
    const { api, context, person } = await aiOnContext();
    const { createCanvas } = require("@napi-rs/canvas") as {
      createCanvas(w: number, h: number): {
        getContext(kind: "2d"): { getImageData(x: number, y: number, w: number, h: number): ImageData };
        encode(format: "jpeg", quality: number): Promise<Buffer>;
      };
    };
    const withCanvas: TextExtractLoaders = {
      ...realLoaders,
      rasterizer: {
        createSurface(width, height) {
          const canvas = createCanvas(width, height);
          const ctx = canvas.getContext("2d");
          return {
            canvas,
            canvasContext: ctx,
            getImageData: () => ctx.getImageData(0, 0, width, height),
            encodeJpeg: async (q) => new Uint8Array(await canvas.encode("jpeg", Math.round(q * 100))),
            release() {},
          };
        },
      },
    };
    const sentPages: unknown[] = [];
    const original = api.extractDocumentUpload.bind(api);
    api.extractDocumentUpload = (async (id: string, text: string, pages?: unknown[] | null) => {
      sentPages.push(...(pages ?? []));
      return original(id, text, pages as never);
    }) as typeof api.extractDocumentUpload;

    const uploaded: string[] = [];
    const { host, root } = await mount(context, (id) => uploaded.push(id), withCanvas);
    await chooseAndSubmit(host, person.id, fixtures.scannedPdf(20), "scanned-pcsp.pdf");
    await waitFor(() => uploaded.length > 0, 60_000);

    assert.equal(uploaded.length, 1, "handed to the review queue");
    assert.doesNotMatch(host.textContent ?? "", /No readable text found/);
    assert.equal(sentPages.length, 20);
    assert.ok(sentPages.every((p) => (p as { kind: string }).kind === "image"));
    assert.deepEqual(sentPages.map((p) => (p as { page: number }).page), Array.from({ length: 20 }, (_, i) => i + 1));
    const uploads = await api.listDocumentUploads();
    assert.equal(uploads.length, 1);
    await act(async () => root.unmount());
    host.remove();
  });
});
