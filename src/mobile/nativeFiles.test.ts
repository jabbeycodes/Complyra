import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blobToBase64,
  printFileName,
  safeShareName,
  shareFileNatively,
  type NativeFileApi,
} from "./nativeFiles";

test("share names drop characters that are not allowed in file paths", () => {
  assert.equal(safeShareName("Q3 audit: Oak/Elm.pdf"), "Q3 audit- Oak-Elm.pdf");
  assert.equal(safeShareName("   "), "Complyrer file");
});

test("print requests without a name get a sensible default", () => {
  assert.equal(printFileName(new Blob(["x"], { type: "application/pdf" })), "Complyrer print.pdf");
  assert.equal(printFileName(new Blob(["x"], { type: "text/csv" })), "Complyrer export.csv");
  assert.equal(printFileName(new Blob(["x"])), "Complyrer file");
});

test("files are base64-encoded for the native write", async () => {
  assert.equal(await blobToBase64(new Blob(["hello"])), "aGVsbG8=");
});

/** Fake device that records the order of calls and how the share settles. */
function fakeApi(share: () => Promise<void>, remove: () => Promise<void> = async () => {}) {
  const calls: string[] = [];
  const api: NativeFileApi = {
    async write(path) {
      calls.push(`write:${path}`);
      return `file:///cache/${path}`;
    },
    async share(_title, uri) {
      calls.push(`share-start:${uri}`);
      await share();
      calls.push("share-settled");
    },
    async remove(path) {
      calls.push(`remove:${path}`);
      await remove();
    },
  };
  return { api, calls };
}

test("the cached export is removed after a successful share, not before", async () => {
  const { api, calls } = fakeApi(async () => {});
  await shareFileNatively("Audit.pdf", new Blob(["x"]), api);
  assert.deepEqual(calls, [
    "write:Audit.pdf",
    "share-start:file:///cache/Audit.pdf",
    "share-settled",
    "remove:Audit.pdf",
  ]);
});

test("the cached export is removed when the user cancels the share sheet", async () => {
  const { api, calls } = fakeApi(async () => {
    throw new Error("Share canceled");
  });
  await shareFileNatively("Audit.pdf", new Blob(["x"]), api);
  assert.equal(calls.at(-1), "remove:Audit.pdf");
});

test("the cached export is removed when the share fails, and the failure still surfaces", async () => {
  const { api, calls } = fakeApi(async () => {
    throw new Error("No activity available");
  });
  await assert.rejects(
    shareFileNatively("Audit.pdf", new Blob(["x"]), api),
    /No activity available/,
  );
  assert.equal(calls.at(-1), "remove:Audit.pdf");
});

test("a failed cleanup does not turn a successful share into an error", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { api, calls } = fakeApi(
      async () => {},
      async () => {
        throw new Error("File does not exist");
      },
    );
    await shareFileNatively("Audit.pdf", new Blob(["x"]), api);
    assert.equal(calls.at(-1), "remove:Audit.pdf");
  } finally {
    console.warn = warn;
  }
});
