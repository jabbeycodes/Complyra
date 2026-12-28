import { test } from "node:test";
import assert from "node:assert/strict";
import { printFile, safeFileName, shareFile, type FileBridge } from "./nativeFiles";

function fake(shareError?: Error, printError?: Error) {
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
    print: async (title, uri) => {
      log.push(`print ${title} ${uri}`);
      if (printError) throw printError;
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

// T546: Print in the phone app opens the system print dialog on the file.
test("print opens the print dialog on the written file", async () => {
  const { log, bridge } = fake();
  assert.equal(await printFile("Profile.pdf", new Blob(["pdf"]), bridge), "print");
  assert.deepEqual(log, ["clear", "write Profile.pdf pdf", "print Profile.pdf file:///cache/Profile.pdf"]);
});

test("when the print dialog cannot open, the share sheet opens instead", async () => {
  const { log, bridge } = fake(undefined, new Error("PagePrinter.printFile() is not implemented on ios"));
  assert.equal(await printFile("Profile.pdf", new Blob(["pdf"]), bridge), "share");
  assert.deepEqual(log.slice(-2), [
    "print Profile.pdf file:///cache/Profile.pdf",
    "share Profile.pdf file:///cache/Profile.pdf",
  ]);
});

test("print fails loudly only when neither dialog can open", async () => {
  const { bridge } = fake(new Error("No space left"), new Error("cannot print"));
  await assert.rejects(printFile("Profile.pdf", new Blob(["x"]), bridge), /No space left/);
});
