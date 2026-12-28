import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  alphabetical,
  editDistance,
  frequentPeople,
  matchScore,
  normalizeName,
  searchPeople,
} from "./personFilterMatch";

const PEOPLE = [
  { id: "a", name: "Alex Morgan" },
  { id: "b", name: "Jordan Lee" },
  { id: "c", name: "Taylor Reed" },
  { id: "d", name: "Casey Brooks" },
  { id: "e", name: "José Álvarez" },
  { id: "f", name: "Morgan Ellis" },
];

describe("person filter matching", () => {
  it("normalizes case, accents and spacing", () => {
    assert.equal(normalizeName("  José   ÁLVAREZ "), "jose alvarez");
  });

  it("ranks prefix, word start, substring, initials, subsequence, typo", () => {
    assert.equal(matchScore("Alex Morgan", "ale"), 0);
    assert.equal(matchScore("Alex Morgan", "MOR"), 1);
    assert.equal(matchScore("Alex Morgan", "organ"), 2);
    assert.equal(matchScore("Alex Morgan", "am"), 3);
    assert.equal(matchScore("Alex Morgan", "axmrg"), 4);
    assert.equal(matchScore("Alex Morgan", "mrogan"), 5, "swapped letters");
    assert.equal(matchScore("Jordan Lee", "jordna"), 5, "typo at the end");
    assert.equal(matchScore("Taylor Reed", "tailor"), 5, "one wrong letter");
    assert.equal(matchScore("José Álvarez", "alvar"), 1, "accents never matter");
  });

  it("an empty query matches everyone; nonsense matches no one", () => {
    assert.equal(matchScore("Alex Morgan", "   "), 0);
    assert.equal(matchScore("Alex Morgan", "zzq"), null);
    assert.equal(matchScore("Alex Morgan", "x"), 2, "single letter only by substring");
    assert.equal(matchScore("Taylor Reed", "q"), null);
  });

  it("search lists best matches first, then A–Z within a rank", () => {
    assert.deepEqual(
      searchPeople(PEOPLE, "mor").map((p) => p.name),
      ["Morgan Ellis", "Alex Morgan"],
    );
    assert.deepEqual(searchPeople(PEOPLE, "nobody-here"), []);
    // A three-letter query never pulls in a near-miss ("mor" ≠ "jor").
    assert.equal(matchScore("Jordan Lee", "mor"), null);
    // In-order letters must start at a word: "mor" is not in "caMerOn pRice".
    assert.equal(matchScore("Cameron Price", "mor"), null);
  });

  it("A–Z ignores case and accents", () => {
    assert.deepEqual(
      alphabetical(PEOPLE).map((p) => p.id),
      ["a", "d", "b", "e", "f", "c"],
    );
  });

  it("edit distance counts an adjacent swap as one edit", () => {
    assert.equal(editDistance("mrogan", "morgan"), 1);
    assert.equal(editDistance("kitten", "sitting"), 3);
  });

  it("frequent people are the most-rowed, ties by earliest row, unassigned skipped", () => {
    const rows = [
      { personId: "c", at: "2026-12-08T13:00" },
      { personId: "a", at: "2026-12-09T13:00" },
      { personId: "a", at: "2026-12-07T13:00" },
      { personId: "b", at: "2026-12-06T13:00" },
      { personId: "c", at: "2026-12-10T13:00" },
      { personId: null, at: "2026-12-05T13:00" },
      { personId: "d", at: "2026-12-05T13:00" },
    ];
    assert.deepEqual(frequentPeople(rows), ["a", "c", "d"]);
    assert.deepEqual(frequentPeople(rows, 1), ["a"]);
    assert.deepEqual(frequentPeople([]), []);
  });
});
