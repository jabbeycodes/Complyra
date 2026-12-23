/** T690/T689: identity numbers are taken out of printed text however they were typed, and clinical numbers are not. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { cleaner } from "./emergencySheet";
import { emptyProfile, type IndividualProfile } from "./planStack";
import type { IndividualRecord } from "./types";

const person = (medicaidNumber: string, dmhId: string): IndividualProfile =>
  ({ ...emptyProfile({ id: "i1", fullName: "Sample Person" } as IndividualRecord), medicaidNumber, dmhId });
const clean = cleaner(person("MO7788990", "DMH-55221"), [{ medicaidNumber: "4433-2211", dmhId: "990417" }]);

const gone: [string, string, RegExp][] = [
  ["a dashed Social Security number", "Called about 123-45-6789 today", /6789/],
  ["an undashed one", "Called about 123456789 today", /6789/],
  ["a spaced one", "Called about 123 45 6789 today", /6789/],
  ["one with long dashes", "Called about 123\u201345\u20136789 today", /6789/],
  ["one with dots", "Called about 123.45.6789 today", /6789/],
  ["one with spaces around the dashes", "Called about 123 - 45 - 6789 today", /6789/],
  ["this person's Medicaid number as filed", "Card MO7788990 shown", /7788990/],
  ["this person's Medicaid number spaced out", "Card MO 778 8990 shown", /778|8990/],
  ["this person's Medicaid number hyphenated", "Card mo-7788-990 shown", /7788|990/],
  ["this person's Medicaid number without its letters", "Card 7788990 shown", /7788990/],
  ["this person's DMH number without its dash", "File DMH55221 updated", /55221/],
  ["this person's DMH number on its own", "File 55221 updated", /55221/],
  ["another Individual's Medicaid number with no label", "Rode with a housemate, 44332211, to the clinic", /44332211/],
  ["another Individual's Medicaid number typed another way", "Rode with a housemate, 4433 2211, to the clinic", /4433|2211/],
  ["another Individual's DMH number", "Housemate 990417 was there", /990417/],
  ["a Medicaid number nobody on the roster has", "Visitor card 87654321 copied", /87654321/],
  ["a lettered Medicaid number nobody on the roster has", "Visitor card IL2345678 copied", /2345678/],
  ["a labelled number in groups", "Medicaid 1234 5678 on the card", /1234|5678/],
  ["a short labelled DMH number", "See DMH 4821 for the plan", /4821/],
];
for (const [what, text, secret] of gone) {
  test(`${what} is taken out`, () => {
    const printed = clean(text);
    assert.doesNotMatch(printed, secret);
    assert.match(printed, /\[number removed\]/);
  });
}

test("a DMH number shorter than five characters is taken out, with or without a label", () => {
  const short = cleaner(person("", "4821"));
  for (const text of ["File 4821 updated.", "DMH ID: 4821", "Client no. 4821", "case #4821", "(4821)"]) assert.doesNotMatch(short(text), /4821/, text);
  // Three characters or fewer cannot be told from a dose or a count, so only a labelled one goes.
  const tiny = cleaner(person("", "100"));
  assert.doesNotMatch(tiny("DMH number 100 on file"), /100/);
  assert.equal(tiny("Took 100 mg"), "Took 100 mg");
  assert.doesNotMatch(cleaner(person("", "D42"))("DMH ID D42"), /D42/);
});

test("doses, readings, dates, times and phone numbers are left alone", () => {
  for (const text of [
    "BP 120/80, then 118/76. Glucose 110 118 125.", "Temp 98.6, weight 180 lb", "Vitamin D 50,000 units weekly", "100000000 units of probiotic",
    "Given 2026-11-03 at 08:00", "Seen 11/03/2026 10:30", "Call 573-555-0144 or (573) 555-0145", "Call 573 555 0144", "Call 573.555.0144",
    "Call 5735550144", "Call 1 573 555 0144", "Call +15735550144", "Medicaid transport: 573-555-0144", "Jefferson City, MO 65101-1234",
    "Rx 1234567 refilled", "Walked 4000 steps", "No DMH visit in 2026", "DMH 2026 review",
  ]) assert.equal(clean(text), text);
  const collides = cleaner(person("", "1200"));
  for (const text of ["1200 mg daily", "1200 ml of fluid", "Call 573-555-1200", "1,200 calories"]) assert.equal(collides(text), text);
  assert.equal(cleaner(person("12080", ""))("BP 120/80"), "BP 120/80");
});

test("words typed where a number belongs do not blank out ordinary text", () => {
  assert.equal(cleaner(person("pending", "unknown"))("Lab result pending, cause unknown"), "Lab result pending, cause unknown");
});

test("no pattern in the app looks behind: iOS 15 cannot read one, and the app would not open", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !name.includes(".test."));
  assert.deepEqual(files.filter((name) => /\(\?<[!=]/.test(readFileSync(`src/${name}`, "utf8"))), []);
});
