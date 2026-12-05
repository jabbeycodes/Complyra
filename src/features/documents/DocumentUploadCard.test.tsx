import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import JSZip from "jszip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { defaultPermissions } from "../../data/permissions";
import DocumentUploadCard from "./DocumentUploadCard";

const dom = new JSDOM("<!doctype html><body></body>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const upload = {
  id: "upload-1",
  individualId: "individual-1",
  documentType: "annual_physician_order",
  originalFilename: "order.docx",
  status: "extracted",
};

async function mount(t: TestContext) {
  let resolveSettings!: (settings: { aiProcessingEnabled: boolean }) => void;
  const settings = new Promise<{ aiProcessingEnabled: boolean }>((resolve) => {
    resolveSettings = resolve;
  });
  const registered: Parameters<DataContextValue["api"]["registerDocumentUpload"]>[0][] = [];
  const extracted: [string, string][] = [];
  const reviewed: string[] = [];
  const api = {
    getAgencyAiSettings: () => settings,
    registerDocumentUpload: async (input: (typeof registered)[number]) => {
      registered.push(input);
      return upload;
    },
    extractDocumentUpload: async (id: string, text: string) => {
      extracted.push([id, text]);
    },
    listDocumentUploads: async () => [upload],
    getDocumentExtraction: async () => ({ extraction: { id: "extract-1", extractedData: {} }, items: [] }),
  };
  const value = {
    api,
    session: { permissions: defaultPermissions("administrator") },
    workspace: { individuals: [{ id: upload.individualId, name: "Test individual" }] },
  } as unknown as DataContextValue;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(
      <DataContext.Provider value={value}>
        <DocumentUploadCard onUploaded={(id) => reviewed.push(id)} />
      </DataContext.Provider>,
    );
  });
  const view = within(container);
  const individual = view.getByLabelText("Individual") as HTMLSelectElement;
  const documentType = view.getByLabelText("Document type") as HTMLSelectElement;
  const input = view.getByLabelText(/File \(PDF or DOCX/) as HTMLInputElement;
  await act(async () => {
    fireEvent.change(individual, { target: { value: upload.individualId } });
    fireEvent.change(documentType, { target: { value: upload.documentType } });
  });
  return {
    view, individual, documentType, input, registered, extracted, reviewed,
    select: async (file: File) => {
      await act(async () => fireEvent.change(input, { target: { files: [file] } }));
    },
    resolve: async (enabled: boolean) => {
      await act(async () => resolveSettings({ aiProcessingEnabled: enabled }));
    },
    submit: async () => {
      await act(async () => fireEvent.click(view.getByRole("button", { name: /Upload .*Physician Order/i })));
    },
  };
}

test("AI settings resolving off preserves the form and files the selected original without extraction", async (t) => {
  const form = await mount(t);
  const file = new File(["sample content"], "order.docx", {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  await form.select(file);
  await form.resolve(false);

  assert.ok(form.view.getByText("AI processing is off for this agency."));
  assert.strictEqual(form.view.getByLabelText(/File \(PDF or DOCX/), form.input);
  assert.strictEqual(form.input.files?.[0], file);
  assert.equal(form.individual.value, upload.individualId);
  assert.equal(form.documentType.value, upload.documentType);

  await form.submit();
  assert.ok(form.view.getByText("Document filed successfully."));
  assert.deepEqual(form.registered, [{
    individualId: upload.individualId,
    documentType: upload.documentType,
    originalFilename: file.name,
    mimeType: file.type,
    fileOnly: true,
    file,
  }]);
  assert.deepEqual(form.extracted, []);
  assert.deepEqual(form.reviewed, []);
});

test("the upload form names a rejected file and shows the type or size reason immediately", async (t) => {
  const form = await mount(t);
  await form.resolve(false);
  await form.select(new File(["sample"], "wrong.txt", { type: "text/plain" }));
  assert.match(form.view.getByRole("alert").textContent ?? "", /wrong\.txt.*Choose a PDF or DOCX/);
  const oversized = new File(["sample"], "oversized.pdf", { type: "application/pdf" });
  Object.defineProperty(oversized, "size", { value: 16 * 1024 * 1024 });
  await form.select(oversized);
  assert.match(form.view.getByRole("alert").textContent ?? "", /oversized\.pdf.*15 MB or smaller/);
  assert.deepEqual(form.registered, []);
});

test("AI on registers the original and sends extracted text through to review", async (t) => {
  const form = await mount(t);
  await form.resolve(true);
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example physician order</w:t></w:r></w:p></w:body></w:document>');
  const bytes = await zip.generateAsync({ type: "arraybuffer" });
  await form.select(new File([bytes], upload.originalFilename, {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  }));
  await form.submit();
  await waitFor(() => assert.deepEqual(form.reviewed, [upload.id]));
  assert.equal(form.registered.length, 1);
  assert.equal(form.registered[0].fileOnly, undefined);
  assert.deepEqual(form.extracted, [[upload.id, "Example physician order"]]);
});
