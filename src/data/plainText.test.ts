import { test } from "node:test";
import assert from "node:assert/strict";
import { initials, plainNames, plainText } from "./plainText";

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

test("T728: an avatar shows two letters, never a tag, a bracket or a third name", () => {
  assert.equal(initials("Sample <b>Bold</b> Person"), "SP");
  assert.equal(initials("<b>Sample</b> Person"), "SP");
  assert.equal(initials("Sample Middle Person"), "SP");
  assert.equal(initials("  sample   (Sam)  person "), "SP");
  assert.equal(initials("Élodie O’Hara"), "ÉO");
  assert.equal(initials("Sample"), "S");
  assert.equal(initials("<b></b>"), "?");
});

test("T728: a read's names are made plain; what someone wrote or signed is not", () => {
  const typed = "Sample <b>Bold</b> Person";
  const row = {
    individualName: typed,
    names: ["not a name field <b>x</b>"],
    note: "Wrote <b>this</b>",
    signatureName: typed,
    signedByName: typed,
    certName: "CPR <b>Adult</b>",
    logs: [{ givenByName: typed, at: new Date(0) }],
  };
  const plain = plainNames(row);
  assert.equal(plain.individualName, "Sample Bold Person");
  assert.equal(plain.logs[0].givenByName, "Sample Bold Person");
  assert.equal(plain.logs[0].at, row.logs[0].at);
  assert.equal(plain.note, row.note);
  assert.equal(plain.names, row.names);
  assert.equal(plain.signatureName, typed);
  assert.equal(plain.signedByName, typed);
  assert.equal(plain.certName, row.certName, "a certificate's title is sealed as stored");
  assert.equal(row.individualName, typed, "the stored row is not changed");
  const clean = { rows: [{ staffName: "Sample Person" }] };
  assert.equal(plainNames(clean), clean, "nothing to clean: the same object");
});
