import assert from "node:assert/strict";
import test from "node:test";
import { evidenceNames, looselyNames } from "./evidenceMatch";

const yes: [string, string][] = [
  ["CPR", "CPR & First Aid Certification"],
  ["cpr-certification", "CPR"],
  ["bls", "BLS Provider Card"],
  ["hipaa", "HIPAA 107"],
  ["g-tube", "G-tube training"],
  ["Abuse and Neglect", "Abuse & Neglect 200"],
  ["L1MA", "Level 1 Medication Aide"],
  ["Level 1 Medication Aide", "Level I Medication Aide (L1MA)"],
  ["CPI", "Crisis Prevention Institute"],
  ["Positive Behavior Support", "PBS refresher"],
  ["CPR & First Aid", "First Aid / CPR"],
  ["Driver's License", "Drivers License"],
];
const no: [string, string][] = [
  ["med", "Medical waste"],
  ["CPR & First Aid", "CPR"],
  ["CPI/PBS", "CPI"],
  ["Level 1 Medication Aide", "Medication"],
  ["Level 1 Medication Aide", "Level 2 Medication Aide"],
  ["CPR", "CPRN orientation"],
  ["CPR", ""],
  ["", "CPR"],
  ["!!", "CPR"],
];
for (const [want, have] of yes) test(`"${have}" names "${want}"`, () => assert.equal(evidenceNames(want, have), true));
for (const [want, have] of no) test(`"${have}" does not name "${want}"`, () => assert.equal(evidenceNames(want, have), false));

test("the old partial match is still recognised, so a person can review it", () => {
  assert.equal(looselyNames("CPR & First Aid", "CPR"), true);
  assert.equal(looselyNames("MVR", "CPR"), false);
});
