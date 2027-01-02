import assert from "node:assert/strict";
import { test } from "node:test";
import { programSiteCountLabel } from "./SitesList";

test("program site counts use the singular only for one site", () => {
  assert.equal(programSiteCountLabel(0), "0 program sites");
  assert.equal(programSiteCountLabel(1), "1 program site");
  assert.equal(programSiteCountLabel(2), "2 program sites");
});
