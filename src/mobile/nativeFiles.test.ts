import { test } from "node:test";
import assert from "node:assert/strict";
import { safeFileName, shareFile, type FileBridge } from "./nativeFiles";

function fake(shareError?: Error) {
  const log: string[] = [];
  const bridge: FileBridge = {
    clear: async () => void log.push("clear"),
    write: async (name, base64) => {
      log.push(`write ${name} ${Buffer.from(base64, "base64").toString()}`);
      return `file:///cache/${name}`;
    },
    share: async (title, uri) => {
      log.push(`share ${title} ${uri}`);
      if (shareError) throw shareError;
    },
  };
  return { log, bridge };
}

test("file names cannot leave the export folder", () => {
  assert.equal(safeFileName("../../etc/passwd"), "etc-passwd");
  assert.equal(safeFileName("MAR: May/June?.pdf"), "MAR- May-June-.pdf");
  assert.equal(safeFileName(" .. "), "document");
});

test("a shared file replaces earlier exports, then opens the share sheet", async () => {
  const { log, bridge } = fake();
  await shareFile("MAR.pdf", new Blob(["hello"]), bridge);
  assert.deepEqual(log, ["clear", "write MAR.pdf hello", "share MAR.pdf file:///cache/MAR.pdf"]);
});

test("closing the share sheet is not an error", async () => {
  const { bridge } = fake(new Error("Share canceled"));
  await shareFile("MAR.pdf", new Blob(["x"]), bridge);
});

test("a real share failure is reported", async () => {
  const { bridge } = fake(new Error("No space left"));
  await assert.rejects(shareFile("MAR.pdf", new Blob(["x"]), bridge), /No space left/);
});
