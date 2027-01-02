import { test } from "node:test";
import assert from "node:assert/strict";
import { printFile, safeFileName, shareFile, type FileBridge } from "./nativeFiles";

function fake(shareError?: Error, printError?: Error, doneWhenSettled = false) {
  const log: string[] = [];
  const bridge: FileBridge = {
    doneWhenSettled,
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

// PR #347 review, 2026-12-04: exports can hold PHI, so on iOS (where the sheet
// reports back only once the chosen app has the file) the copy goes right away.
const iphone = (shareError?: Error, printError?: Error) => fake(shareError, printError, true);

test("iPhone: the copy is removed after the share finishes, not before", async () => {
  const { log, bridge } = iphone();
  let finish = () => {};
  const share = bridge.share;
  bridge.share = async (title, uri) => {
    await share(title, uri);
    await new Promise<void>((resolve) => { finish = resolve; });
  };
  const done = shareFile("MAR.pdf", new Blob(["x"]), bridge);
  while (!log.some((line) => line.startsWith("share"))) await new Promise((r) => setTimeout(r, 1));
  assert.match(log.at(-1)!, /^share/, "the file is still there while the sheet is open");
  finish();
  await done;
  assert.equal(log.at(-1), "clear");
});

test("iPhone: the copy is removed when the share is cancelled", async () => {
  const { log, bridge } = iphone(new Error("Share canceled"));
  await shareFile("MAR.pdf", new Blob(["x"]), bridge);
  assert.equal(log.at(-1), "clear");
});

test("iPhone: the copy is removed when the share fails, and the failure still shows", async () => {
  const { log, bridge } = iphone(new Error("Error sharing item"));
  await assert.rejects(shareFile("MAR.pdf", new Blob(["x"]), bridge), /Error sharing item/);
  assert.equal(log.at(-1), "clear");
});

test("iPhone: a half-written copy is removed when the phone runs out of space", async () => {
  const { log, bridge } = iphone();
  bridge.write = async () => { log.push("write"); throw new Error("No space left"); };
  await assert.rejects(shareFile("MAR.pdf", new Blob(["x"]), bridge), /No space left/);
  assert.deepEqual(log, ["clear", "write", "clear"]);
});

test("iPhone: a cleanup that fails never turns a good share into an error", async () => {
  const { bridge } = iphone();
  let clears = 0;
  bridge.clear = async () => { if (++clears === 2) throw new Error("locked"); };
  await shareFile("MAR.pdf", new Blob(["x"]), bridge);
  assert.equal(clears, 2);
});

test("iPhone: the copy is removed after printing, and after print falls back to sharing", async () => {
  const printed = iphone();
  assert.equal(await printFile("P.pdf", new Blob(["x"]), printed.bridge), "print");
  assert.equal(printed.log.at(-1), "clear");
  const shared = iphone(undefined, new Error("cannot print"));
  assert.equal(await printFile("P.pdf", new Blob(["x"]), shared.bridge), "share");
  assert.deepEqual(shared.log.slice(-2).map((line) => line.split(" ")[0]), ["share", "clear"]);
});

test("Android: the copy stays until the next export, because the other app may still be reading it", async () => {
  const { log, bridge } = fake();
  await shareFile("MAR.pdf", new Blob(["x"]), bridge);
  assert.match(log.at(-1)!, /^share/);
});
