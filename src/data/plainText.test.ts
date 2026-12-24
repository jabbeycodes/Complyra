import { test } from "node:test";
import assert from "node:assert/strict";
import { plainText } from "./plainText";

test("T224: formatting tags typed into a name do not show as text", () => {
  assert.equal(plainText("Sample Person <b>Bold</b> Test"), "Sample Person Bold Test");
  assert.equal(plainText("Read <script>x</script>plan<br/>today"), "Read x plan today");
  assert.equal(plainText('<span class="a">Plan</span>'), "Plan");
});

test("ordinary text is untouched, including comparisons and quotes", () => {
  for (const text of ["Weight < 120 lb and > 90 lb", "O'Brien-Smith \"JJ\"", "A <3 B", "<name on file>", "Fluid 2 > 1", ""]) {
    assert.equal(plainText(text), text);
  }
});
