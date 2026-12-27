import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PRINT_LIMIT_MS, PRINT_SLOW_MESSAGE, pdfPageCount, printableWithin, runPrintable } from "./openFile";
import { IMAGE_LIMIT_MS, imageDataUrlForPdf } from "./pdfImage";

/** T701: a request that never answered left the button on "Preparing…" for good. */
beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => mock.timers.reset());

const never = () => new Promise<never>(() => {});

test("a printable that never arrives ends in words the person can act on", async () => {
  const made = printableWithin(never);
  mock.timers.tick(PRINT_LIMIT_MS);
  await assert.rejects(made, { message: PRINT_SLOW_MESSAGE });
  assert.match(PRINT_SLOW_MESSAGE, /try again/i);
});

test("a button's print or download has the same limit", async () => {
  const made = runPrintable("download", never);
  mock.timers.tick(PRINT_LIMIT_MS);
  await assert.rejects(made, { message: PRINT_SLOW_MESSAGE });
});

test("a printable that arrives in time is handed over, and its own error is kept", async () => {
  assert.equal(await printableWithin(async () => "file"), "file");
  await assert.rejects(printableWithin(async () => { throw new Error("Choose a home first."); }), { message: "Choose a home first." });
});

test("a photo or logo that never loads is left out, and the page still prints", async () => {
  const image = imageDataUrlForPdf("https://files.invalid/photo", { fetchImpl: never as unknown as typeof fetch });
  mock.timers.tick(IMAGE_LIMIT_MS);
  assert.equal(await image, null);
  assert.ok(IMAGE_LIMIT_MS < PRINT_LIMIT_MS, "the picture gives up before the document does");
});

test("a photo whose bytes stall after the headers is left out too", async () => {
  const stalled = async () => ({ ok: true, blob: never }) as unknown as Response;
  const image = imageDataUrlForPdf("https://files.invalid/photo", { fetchImpl: stalled as unknown as typeof fetch });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  mock.timers.tick(IMAGE_LIMIT_MS);
  assert.equal(await image, null);
});

test("the page count is read from the file, and an uploaded picture has none", async () => {
  const pdf = new Blob(["%PDF\n/Type /Pages\n/Type /Page\n/Type /Page\n"], { type: "application/pdf" });
  assert.equal(await pdfPageCount(pdf), 2);
  assert.equal(await pdfPageCount(new Blob(["/Type /Page"], { type: "image/png" })), null);
});

test("no screen waits for a stored or made file without a limit", () => {
  const screens = readdirSync("src/features", { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."));
  const bare = screens.filter((name) => /await api\.(?:download[A-Z]\w*|getChartFile|get\w*Pdf)\(/.test(readFileSync(`src/features/${name}`, "utf8")));
  assert.deepEqual(bare, [], "wrap these reads in printableWithin, or hand them to runPrintable");
});
