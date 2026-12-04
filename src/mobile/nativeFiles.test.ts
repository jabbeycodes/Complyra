import { test } from "node:test";
import assert from "node:assert/strict";
import { printFileName, safeShareName } from "./nativeFiles";

test("share names drop characters that are not allowed in file paths", () => {
  assert.equal(safeShareName("Q3 audit: Oak/Elm.pdf"), "Q3 audit- Oak-Elm.pdf");
  assert.equal(safeShareName("   "), "Complyrer file");
});

test("print requests without a name get a sensible default", () => {
  assert.equal(printFileName(new Blob(["x"], { type: "application/pdf" })), "Complyrer print.pdf");
  assert.equal(printFileName(new Blob(["x"], { type: "text/csv" })), "Complyrer export.csv");
  assert.equal(printFileName(new Blob(["x"])), "Complyrer file");
});
